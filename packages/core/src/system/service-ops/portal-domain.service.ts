import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "node:crypto";
import { EntityManager, IsNull, Repository } from "typeorm";
import { INTERNAL_APP_ROOT, isInternalAppPath, isPublicLinkQuery, findBestRouteMatch, matchPrimaryRendererAsset, rebasePortalPath, matchRoutePattern, normalizePortalOrigin, parseRoutePattern, portalPathSuffix, routePatternsOverlap, routeStaticRoot } from "@mosaic-base/common";
import type { MosaicPageMount, MosaicPageTarget } from "@mosaic-base/common";
import { ServiceRegistryEntity } from "./service-registry.entity";
import { PortalDomainRequest, PortalDomainRevision } from "./portal-domain.entity";
import {
    configuredPortalOrigin, isPortalIndexable, isPortalPathAllowed, parsePortalPublicApiPath, portalAlias, portalAliasFor, portalArray,
    portalCapabilities, portalInput, portalMapping, portalMountFor, portalOriginalPath, portalPlatformRoute,
    portalPrefixPattern, portalProtocolDelegationInput, portalPublicApiRule, portalRequestPath, portalStaticPath,
    PortalCapability, PortalDomainConfiguration, PortalMappingInput, PortalMount, PortalProtocolDelegation,
    PortalProtocolDelegationInput, PortalRequestPath,
} from "./portal-domain-routing";
import { allowedSiteApi, inspectSiteIdentity, siteApi } from "./portal-site-identity";
import type { StorefrontHandoffDestination } from "./commerce-storefront-handoff.entity";
import { serviceRegistrationTransaction } from "./service-registration";
import { ServiceRegistryService } from "./service-registry.service";

/** Identifies the routing of one published page mount, including subpath rebasing. */
export function pageMountContract(mount: PortalMount): string {
    return createHash("sha256").update(JSON.stringify([
        mount.contract, mount.path, mount.pattern, mount.targetPrefix ?? null, mount.preservePath === true,
    ])).digest("hex");
}

const sharedSiteAssets = new Set(["/logo.svg", "/favicon.ico", "/favicon.svg", "/favicon.png",
    "/apple-touch-icon.png", "/manifest.webmanifest"]);

@Injectable()
export class PortalDomainService {
    constructor(
        @InjectRepository(PortalDomainRevision) private readonly revisions: Repository<PortalDomainRevision>,
        private readonly registry: ServiceRegistryService,
    ) {}

    private current(origin: string, manager = this.revisions.manager) {
        return manager.getRepository(PortalDomainRevision).findOne({
            where: { host: new URL(origin).host }, order: { version: "DESC" },
        });
    }

    private latest(manager: EntityManager) {
        return manager.getRepository(PortalDomainRevision).createQueryBuilder("revision")
            .leftJoin(PortalDomainRevision, "newer", "newer.host = revision.host AND newer.version > revision.version")
            .where("newer.host IS NULL").orderBy("revision.host", "ASC").getMany();
    }

    async list() {
        const domains = await this.latest(this.revisions.manager);
        const pending = await this.revisions.manager.getRepository(PortalDomainRequest).find({
            where: { publishedVersion: IsNull() }, order: { recordedAt: "DESC" },
        });
        return { domains, pending, primaryOrigin: this.primaryOrigin() };
    }

    history(origin: unknown) {
        const host = new URL(configuredPortalOrigin(origin)).host;
        return this.revisions.find({ where: { host }, order: { version: "DESC" } });
    }

    preview(raw: unknown) {
        return this.configuration(raw, this.revisions.manager);
    }

    publish(raw: unknown, actor: string) {
        const input = portalInput(raw);
        return this.write(async manager => {
            const origin = configuredPortalOrigin(portalInput(input.configuration).origin);
            const current = await this.checkVersion(origin, input.expectedVersion, manager);
            const configuration = await this.configuration(input.configuration, manager, false, current?.configuration);
            return this.append(configuration, current, actor, configuration.enabled ? "publish" : "disable", manager);
        });
    }

    rollback(raw: unknown, actor: string) {
        const input = portalInput(raw);
        const origin = configuredPortalOrigin(input.origin);
        return this.write(async manager => {
            const current = await this.checkVersion(origin, input.expectedVersion, manager);
            const old = await manager.getRepository(PortalDomainRevision).findOne({
                host: new URL(origin).host, version: this.version(input.version),
            });
            if (!old) throw new NotFoundException("PORTAL_REVISION_NOT_FOUND");
            const configuration = await this.configuration(old.configuration, manager, true);
            return this.append(configuration, current, actor, "rollback", manager);
        });
    }

    disable(raw: unknown, actor: string) {
        const input = portalInput(raw);
        const origin = configuredPortalOrigin(input.origin);
        return this.write(async manager => {
            const current = await this.checkVersion(origin, input.expectedVersion, manager);
            if (!current || current.configuration.origin !== origin) throw new NotFoundException("PORTAL_DOMAIN_NOT_FOUND");
            return this.append({ ...current.configuration, enabled: false }, current, actor, "disable", manager);
        });
    }

    setIdentity(raw: unknown, actor: string) {
        const input = portalInput(raw);
        const origin = configuredPortalOrigin(input.origin);
        return this.write(async manager => {
            const current = await this.checkVersion(origin, input.expectedVersion, manager);
            if (!current || current.configuration.origin !== origin) throw new NotFoundException("PORTAL_DOMAIN_NOT_FOUND");
            const config = { ...current.configuration };
            if (input.identity === null) {
                delete config.identity;
                return this.append(config, current, actor, "withdraw-identity", manager);
            }
            if (config.productCookies) throw new ConflictException("PORTAL_PRODUCT_INVALID");
            const selection = portalInput(input.identity);
            if (Object.keys(selection).some(key => key !== "realmKey" && key !== "applicationKey" && key !== "api") ||
                typeof selection.realmKey !== "string" || typeof selection.applicationKey !== "string")
                throw new BadRequestException("PORTAL_IDENTITY_INVALID");
            const api = siteApi(selection.api);
            if (selection.api !== undefined && !api) throw new BadRequestException("PORTAL_SITE_API_INVALID");
            const binding = await inspectSiteIdentity(config, { api,
                realmKey: selection.realmKey, applicationKey: selection.applicationKey,
            }, this.registry, manager);
            if (!binding) throw new BadRequestException("PORTAL_IDENTITY_UNAVAILABLE");
            config.identity = { ...binding, version: current.version + 1, clientId: randomUUID() };
            return this.append(config, current, actor, "register-identity", manager);
        });
    }

    /** Re-read the current binding at every authorization boundary. An old domain revision is never a credential. */
    async siteIdentity(origin: string) {
        const config = (await this.current(configuredPortalOrigin(origin)))?.configuration;
        const registration = config?.identity;
        if (!config || config.origin !== origin || !registration) return null;
        const primary = this.primaryOrigin();
        if (primary && new URL(primary).hostname === new URL(origin).hostname) return null;
        const live = await inspectSiteIdentity(config, registration, this.registry, this.revisions.manager);
        return live && live.binding === registration.binding && live.redirectUri === registration.redirectUri ? registration : null;
    }

    async siteContext(origin: string) {
        const revision = await this.current(origin);
        if (!revision?.configuration.identity) return null;
        const registration = await this.siteIdentity(origin);
        if (!registration || registration.clientId !== revision.configuration.identity.clientId) return null;
        const config = revision.configuration;
        const mounts = [config.defaultApp, ...config.mounts].filter((item): item is PortalMount =>
            item?.kind === "page" && item.enabled !== false);
        return { registration, mounts, publicReads: config.publicReads };
    }

    request(raw: unknown, caller: string) {
        const input = portalInput(raw);
        const origin = configuredPortalOrigin(input.origin);
        const rawMapping = portalInput(input.mapping);
        if (rawMapping.preferred === true) throw new ForbiddenException("PORTAL_PREFERENCE_ADMIN_ONLY");
        const direct = rawMapping.entryName === undefined ? portalMapping(rawMapping) : undefined;
        return this.write(async manager => {
            const mapping = direct ?? await this.mapping(rawMapping, manager);
            const current = await this.checkVersion(origin, input.expectedVersion, manager);
            if (current && current.configuration.origin !== origin) throw new ConflictException("PORTAL_REQUEST_ORIGIN_CHANGED");
            const service = await this.registry.getRawByKey(caller, manager);
            const zone = await this.registry.portalZone(mapping.zoneKey, manager);
            if (!service?.enabled || !service.grants?.includes("portal-domain:request") ||
                !zone || (zone.row.declarationOwnerId ?? zone.target.id) !== service.id) {
                throw new ForbiddenException("PORTAL_ZONE_OWNERSHIP_REQUIRED");
            }
            await this.mount(mapping, manager);
            const requests = manager.getRepository(PortalDomainRequest);
            return requests.save(requests.create({
                id: randomUUID(), origin, baseVersion: current?.version ?? 0, mapping,
                requesterId: service.id, requester: service.key, contract: zone.contract,
                recordedAt: new Date().toISOString(), publishedVersion: null,
            }));
        });
    }

    approve(id: string, actor: string) {
        return this.write(async manager => {
            const requests = manager.getRepository(PortalDomainRequest);
            const proposal = await requests.findOne(id);
            if (!proposal) throw new NotFoundException("PORTAL_REQUEST_NOT_FOUND");
            if (proposal.publishedVersion !== null) throw new ConflictException("PORTAL_REQUEST_ALREADY_PUBLISHED");
            const current = await this.checkVersion(proposal.origin, proposal.baseVersion, manager);
            if (current && current.configuration.origin !== proposal.origin) throw new ConflictException("PORTAL_REQUEST_ORIGIN_CHANGED");
            const zone = await this.registry.portalZone(proposal.mapping.zoneKey, manager);
            if (!zone || (zone.row.declarationOwnerId ?? zone.target.id) !== proposal.requesterId ||
                zone.contract !== proposal.contract) throw new ConflictException("PORTAL_ZONE_CONTRACT_CHANGED");
            const draft = current?.configuration ?? { origin: proposal.origin, defaultApp: null, enabled: true };
            const configuration = await this.configuration({
                ...draft,
                mounts: [...(current?.configuration.mounts ?? []), { ...proposal.mapping, contract: proposal.contract }],
            }, manager, true, current?.configuration);
            const published = await this.append(configuration, current, actor, "approve", manager);
            await requests.update(id, { publishedVersion: published.version });
            return published;
        });
    }

    async route(origin: string, rawUrl: string, method: string) {
        const request = portalRequestPath(rawUrl);
        if (!request) return { kind: "error" as const, status: 400 };
        const revision = await this.current(origin);
        if (!revision?.configuration.enabled || revision.configuration.origin !== origin)
            return { kind: "error" as const, status: 404 };
        const config = revision.configuration;
        const choice = this.selectRoute(config, request, method);
        if (choice.kind === "alias") {
            const { alias } = choice;
            if (alias.rule.origin === this.primaryOrigin()) {
                if (!alias.rule.exact || !await this.primaryPage(alias.path))
                    return { kind: "error" as const, status: 404 };
            } else {
                const target = alias.rule.origin === origin ? config : (await this.current(alias.rule.origin))?.configuration;
                if (!target?.enabled || target.origin !== alias.rule.origin ||
                    portalAliasFor(target, { path: alias.path, search: alias.search, reserved: null }, method))
                    return { kind: "error" as const, status: 404 };
                const targetMount = portalMountFor(target.mounts, alias.path) ?? target.defaultApp;
                const destination = await this.destination(targetMount, alias.path);
                if (destination.kind === "error") return destination;
            }
            return {
                kind: "redirect" as const, status: alias.rule.permanent ? 308 : 307,
                location: alias.rule.origin + alias.path + alias.search,
            };
        }
        if (choice.kind === "site") return {
            kind: "site" as const, capabilities: config.capabilities, hasIdentity: Boolean(config.identity),
        };
        if (choice.kind === "core") return { ...choice, capabilities: config.capabilities };
        if (choice.kind === "protocolDelegation") {
            const { delegation } = choice;
            const zone = await this.registry.portalZone(delegation.zoneKey);
            if (!zone || zone.contract !== delegation.contract) return { kind: "error" as const, status: 503 };
            const route = this.registry.resolvePortalZone(zone, delegation.targetPath, false);
            if (!route) return { kind: "error" as const, status: 404 };
            const hostMounts = [config.defaultApp, ...config.mounts].filter((item): item is PortalMount =>
                Boolean(item && item.kind === "page" && item.enabled !== false && !item.exact &&
                    item.zoneKey === delegation.zoneKey && item.contract === delegation.contract));
            const hostMount = hostMounts[0] ?? null;
            const follow = (url: string, followMethod: string) => {
                const candidate = portalRequestPath(url);
                if (!candidate || candidate.reserved) return null;
                const next = this.selectRoute(config, candidate, followMethod);
                if (next.kind !== "mount" || next.mount.kind !== "page" ||
                    next.mount.zoneKey !== delegation.zoneKey || next.mount.contract !== delegation.contract) return null;
                const targetRoute = this.zoneRoute(next.mount, zone, candidate.path);
                return targetRoute && { route: targetRoute, search: candidate.search };
            };
            return {
                kind: "protocolDelegation" as const,
                route,
                zone,
                delegation,
                prefix: hostMount?.path ?? delegation.path,
                originalPrefix: hostMount ? (hostMount.targetPrefix ?? route.mountRoot) : delegation.targetPath,
                search: request.search,
                follow,
                capabilities: config.capabilities,
            };
        }
        if (choice.kind !== "mount") return choice;
        const { mount } = choice;
        const result = await this.destination(mount, request.path, Boolean(config.productCookies));
        if (result.kind === "error") return result;
        if (result.kind === "site") return {
            kind: "site" as const, capabilities: config.capabilities, hasIdentity: Boolean(config.identity),
        };

        const follow = (url: string, followMethod: string) => {
            const candidate = portalRequestPath(url);
            if (!candidate) return null;
            const next = this.selectRoute(config, candidate, followMethod);
            if (next.kind !== "mount" || next.mount !== mount) return null;
            const route = this.zoneRoute(mount, result.zone, candidate.path, Boolean(config.productCookies));
            return route && { route, search: candidate.search };
        };
        return {
            ...result, search: request.search, follow, productCookies: config.productCookies,
            capabilities: config.capabilities, hasIdentity: Boolean(config.identity),
        };
    }

    private selectRoute(config: PortalDomainConfiguration, request: PortalRequestPath, method: string) {
        if (config.productCookies && config.defaultApp) {
            if (request.reserved && !/^\/(auth|api|profile|_next)(\/|$)/.test(request.path))
                return { kind: "error" as const, status: 404 };
            return { kind: "mount" as const, mount: config.defaultApp };
        }
        if (request.reserved) {
            return portalPlatformRoute(config, request, method) ?? { kind: "error" as const, status: 404 };
        }
        const alias = portalAliasFor(config, request, method);
        if (alias) return { kind: "alias" as const, alias };
        const explicit = portalMountFor(config.mounts, request.path);
        if (!explicit && config.sharedSiteAssets !== false && (method === "GET" || method === "HEAD") &&
            config.capabilities.includes("site") && sharedSiteAssets.has(request.path)) return { kind: "site" as const };
        const mount = explicit ?? config.defaultApp;
        return mount ? { kind: "mount" as const, mount } : { kind: "site" as const };
    }

    /**
     * Resolve a batch against one directory snapshot. A link is never a redirect rule.
     * Explicit current mounts fail closed, while global links may return to the original page.
     */
    async links(items: readonly { href: string; zoneKey?: string; entryName?: string; entryId?: number }[],
        current?: { origin: string; prefix: string; original: string } | { primaryRoot: string },
        snapshot?: Awaited<ReturnType<ServiceRegistryService["portalDirectory"]>>,
        domainRevisions?: readonly PortalDomainRevision[]) {
        const primary = this.primaryOrigin();
        const [{ entries, logicalEntries, zones, namedEntries }, revisions] = await Promise.all([snapshot ?? this.registry.portalDirectory(), domainRevisions ?? this.latest(this.revisions.manager)]);
        const active = revisions.map(row => row.configuration).filter(config => config.enabled);
        // Relative fallback is unambiguous only on installations with a single host.
        const primaryHref = (href: string) => primary ? primary + href : active.length ? null : href;
        const preferred = new Map<string, { config: PortalDomainConfiguration; mount: PortalMount }>();
        for (const config of active) {
            for (const mount of [config.defaultApp, ...config.mounts]) {
                if (mount?.preferred && mount.enabled !== false) preferred.set(mount.zoneKey, { config, mount });
            }
        }
        const mapped = current && "origin" in current ? current : undefined;
        const local = mapped && active.find(row => row.origin === mapped.origin);
        return items.map(({ href, zoneKey, entryName, entryId }) => {
            if (entryName !== undefined) {
                const namedKey = namedEntries.get(entryName);
                if (!namedKey || zoneKey !== undefined && zoneKey !== namedKey) return null;
                zoneKey = namedKey;
            }
            const bound = entryName !== undefined || entryId !== undefined;
            if (bound) {
                const zone = zoneKey ? zones.get(zoneKey) : undefined;
                if (!zone || entryId !== undefined && entryId !== zone.row.id) return null;
                const logical = rebasePortalPath(href, "/", routeStaticRoot(zone.pattern));
                if (!logical) return null;
                href = logical;
            }
            if (!href || href.length > 2048 || /[\\\x00-\x20\x7f]/.test(href)) return null;
            if (href === "/" && !current && !zoneKey) return primaryHref("/");
            const [reference, fragment, extra] = href.split("#");
            const request = portalRequestPath(reference);
            if (!request || request.reserved && !(bound && request.reserved === INTERNAL_APP_ROOT) ||
                !isPortalIndexable(request.path, bound) || extra !== undefined ||
                fragment !== undefined && !/^[a-z][a-z0-9_-]{0,99}$/i.test(fragment)) return null;
            // Do not forward arbitrary parameters or credentials between sites.
            if (!isPublicLinkQuery(request.search)) return null;
            let selected: { config: PortalDomainConfiguration; mount: PortalMount } | undefined;
            let key: string;
            if (current && "primaryRoot" in current) {
                const root = current.primaryRoot;
                const owner = findBestRouteMatch(root, entries);
                const hit = findBestRouteMatch(request.path, entries);
                if (!owner || owner.viaAsset || owner.pathPattern === "/*" || !hit || hit.viaAsset ||
                    hit.key !== owner.key || portalPathSuffix(request.path, root) === null) return null;
                const zone = zones.get(owner.key);
                if (!zone || this.registry.resolvePortalZone(zone, request.path)?.mountRoot !== root) return null;
                return href;
            }
            if (mapped) {
                if (!local) return null;
                const matches = [...local.mounts, local.defaultApp].filter((item): item is PortalMount =>
                    item?.kind === "page" && item.path === mapped.prefix && (item.targetPrefix ?? item.path) === mapped.original);
                if (matches.length !== 1) return null;
                selected = { config: local, mount: matches[0] };
                key = selected.mount.zoneKey;
            } else if (bound && zoneKey) {
                key = zoneKey;
                selected = preferred.get(key);
            } else {
                const match = findBestRouteMatch(request.path, logicalEntries, { includePrimaryRendererAssets: true });
                if (!match || match.viaAsset || match.pathPattern === "/*") return null;
                key = match.key;
                selected = preferred.get(key);
            }
            const zone = zones.get(key);
            if (!zone || zone.row.portalAsset || zoneKey && key !== zoneKey || !this.registry.resolvePortalZone(zone, request.path)) return null;
            const { config, mount } = selected ?? {};
            if (config && mount && mount.kind === "page" && mount.enabled !== false && mount.contract === zone.contract) {
                const path = rebasePortalPath(request.path, mount.targetPrefix ?? mount.path, mount.path);
                const target = path && portalRequestPath(path + request.search);
                if (target && !target.reserved && isPortalIndexable(target.path)) {
                    const choice = this.selectRoute(config, target, "GET");
                    if (choice.kind === "mount" && choice.mount === mount &&
                        portalOriginalPath(mount, target.path) === request.path && this.zoneRoute(mount, zone, target.path))
                        return config.origin + path + href.slice(request.path.length);
                }
            }
            if (current || zone.row.portalVisibility === "mapped-only") return null;
            const fallback = findBestRouteMatch(request.path, entries);
            if (!fallback || fallback.viaAsset || fallback.key !== key) return null;
            return primaryHref(href);
        });
    }

    async pageLinks(targets: readonly (MosaicPageTarget | null)[], context?: MosaicPageMount) {
        const [directory, revisions] = await Promise.all([
            this.registry.portalDirectory(), this.latest(this.revisions.manager),
        ]);
        const unique = new Map(targets.flatMap(target => target ? [[JSON.stringify(target), target] as const] : []));
        const results = new Map<string, string | null>();
        const global = [...unique].flatMap(([key, target]) => target.kind === "current" ? [] : [{
            key, href: target.kind === "home" ? "/" : target.path,
            ...(target.kind === "entry" && { entryName: target.name }),
        }]);
        const links = await this.links(global, undefined, directory, revisions);
        global.forEach(({ key }, index) => results.set(key, links[index]));
        if (context) {
            const mapped = revisions.find(row => row.configuration.enabled && row.configuration.origin === context.origin)?.configuration;
            if (mapped || context.origin === this.primaryOrigin()) {
                for (const [key, target] of unique) {
                    if (target.kind === "current")
                        results.set(key, this.currentPageLink(target.path, context, directory, mapped));
                }
            }
        }
        return targets.map(target => target ? results.get(JSON.stringify(target)) ?? null : null);
    }

    private currentPageLink(path: string, context: MosaicPageMount,
        directory: Awaited<ReturnType<ServiceRegistryService["portalDirectory"]>>, mapped?: PortalDomainConfiguration) {
        const href = context.kind === "site" ? path : rebasePortalPath(path, "/", context.prefix);
        if (!href) return null;
        const request = portalRequestPath(href.split("#", 1)[0]);
        if (!request || request.reserved || !isPortalIndexable(request.path)) return null;
        if (mapped) {
            const choice = this.selectRoute(mapped, request, "GET");
            if (context.kind === "site") return choice.kind === "site" ? context.origin + href : null;
            if (choice.kind !== "mount" || choice.mount.kind !== "page" || choice.mount.enabled === false ||
                choice.mount.zoneKey !== context.zoneKey || choice.mount.path !== context.prefix ||
                pageMountContract(choice.mount) !== context.contract) return null;
            const zone = directory.zones.get(context.zoneKey);
            return zone?.contract === choice.mount.contract && this.zoneRoute(choice.mount, zone, request.path) ? context.origin + href : null;
        }
        if (context.kind === "site") {
            return !findBestRouteMatch(request.path, directory.entries) &&
                !findBestRouteMatch(request.path, directory.disabledPrimaryEntries) &&
                !matchPrimaryRendererAsset(request.path) && !directory.pageScopes.has(request.path.split("/")[1])
                ? context.origin + href : null;
        }
        const match = findBestRouteMatch(request.path, directory.entries);
        const zone = directory.zones.get(context.zoneKey);
        if (!match || match.viaAsset || match.key !== context.zoneKey || !zone || zone.contract !== context.contract ||
            routeStaticRoot(zone.pattern) !== context.prefix || !this.registry.resolvePortalZone(zone, request.path)) return null;
        return context.origin + href;
    }

    async navigationEntries(origin?: string) {
        if (origin) return this.publicEntries(origin);
        const snapshot = await this.registry.portalDirectory();
        const candidates = snapshot.entries.flatMap(entry => {
            const pattern = parseRoutePattern(entry.pathPattern);
            if (!pattern || pattern.segments.some(segment => segment.kind === "param")) return [];
            const href = "/" + pattern.segments.flatMap(segment => segment.kind === "static" ? [segment.value] : []).join("/");
            return href === "/" ? [] : [{ entry, href, zoneKey: entry.key }];
        });
        const urls = await this.links(candidates, undefined, snapshot);
        const primary = this.primaryOrigin();
        return candidates.flatMap(({ entry, href }, index) => {
            const url = urls[index];
            if (!url) return [];
            const publicHref = url === (primary ?? "") + href ? href : url;
            return [{ ...entry, publicHref }];
        });
    }

    async serviceMounts(keys: ReadonlySet<string>, directory?: Awaited<ReturnType<ServiceRegistryService["portalDirectory"]>>) {
        const [revisions, { zones }] = await Promise.all([this.latest(this.revisions.manager),
            directory ?? this.registry.portalDirectory()]);
        return revisions.flatMap(({ configuration, version }) =>
            [configuration.defaultApp, ...configuration.mounts].flatMap(mount => {
                if (!mount || !keys.has(mount.zoneKey)) return [];
                const zone = zones.get(mount.zoneKey);
                const choice = this.selectRoute(configuration, { path: mount.path, search: "", reserved: null }, "GET");
                const state = !configuration.enabled || mount.enabled === false ? "disabled"
                    : !zone || zone.contract !== mount.contract ? "unavailable"
                    : choice.kind !== "mount" || choice.mount !== mount ? "shadowed"
                    : this.zoneRoute(mount, zone, mount.path) ? "active" : "pattern";
                return [{ zoneKey: mount.zoneKey, kind: mount.kind, origin: configuration.origin,
                    path: mount.path, pattern: mount.pattern, preferred: mount.preferred === true,
                    defaultApp: configuration.defaultApp === mount, version, state } as const];
            }));
    }

    async publicEntries(origin: string) {
        const revision = await this.current(origin);
        if (!revision?.configuration.enabled || revision.configuration.origin !== origin) return [];
        const entries = [revision.configuration.defaultApp, ...revision.configuration.mounts]
            .filter((mount): mount is PortalMount => Boolean(mount && mount.kind === "page" && mount.enabled !== false && !mount.exact));
        const { zones } = await this.registry.portalDirectory();
        const result = entries.map(mount => {
            const zone = zones.get(mount.zoneKey);
            if (!zone || zone.contract !== mount.contract) return null;
            const original = portalOriginalPath(mount, mount.path);
            const choice = this.selectRoute(revision.configuration, { path: mount.path, search: "", reserved: null }, "GET");
            if (choice.kind !== "mount" || choice.mount !== mount ||
                !original || !matchRoutePattern(zone.pattern, original)) return null;
            if (!isPortalIndexable(original, true) || !isPortalIndexable(mount.path) ||
                portalAliasFor(revision.configuration, { path: mount.path, search: "", reserved: null }, "GET")) return null;
            return {
                key: zone.row.key, pathPattern: isInternalAppPath(zone.pattern.raw) ? mount.pattern : zone.pattern.raw,
                publicHref: mount.path, menuTitle: zone.row.menuTitle,
                menuTitleReference: zone.row.menuTitleReference ?? undefined,
                sortOrder: zone.row.sortOrder ?? 100,
            };
        });
        return result.flatMap(item => item ? [item] : []).sort((a, b) => a.sortOrder - b.sortOrder || a.publicHref.localeCompare(b.publicHref));
    }

    async activeSiteIdentityConfigurations(manager: EntityManager) {
        const active: PortalDomainConfiguration[] = [];
        for (const { configuration } of await this.latest(manager)) {
            const identity = configuration.identity;
            if (!identity) continue;
            const current = await inspectSiteIdentity(configuration, identity, this.registry, manager);
            if (current?.binding === identity.binding) active.push(configuration);
        }
        return active;
    }

    async serviceIdentityImpact(service: ServiceRegistryEntity, manager: EntityManager) {
        const { zones } = await this.registry.portalDirectory(manager);
        const dependsOnService = (key: string) => {
            const zone = zones.get(key);
            return zone?.row.key === service.key || zone?.target.key === service.key;
        };
        const result: Array<{ origin: string; version: number; state: "active" | "stale" }> = [];
        for (const { configuration, version } of await this.latest(manager)) {
            const identity = configuration.identity;
            if (!configuration.enabled || !identity) continue;
            const scopes = new Set([
                identity.api?.scope, ...configuration.publicReads.map(path => path.split("/")[2]),
                ...(configuration.publicApis ?? []).map(rule => rule.scope),
            ]);
            const routes = await Promise.all([...scopes].flatMap(scope =>
                scope ? [this.registry.resolveGatewayTarget(scope, "publicApi", manager)] : []));
            const pageDependency = [configuration.defaultApp, ...configuration.mounts]
                .some(mount => mount && mount.enabled !== false && dependsOnService(mount.zoneKey));
            const protocolDependency = configuration.protocolDelegations?.some(item => dependsOnService(item.zoneKey));
            if (!pageDependency && !protocolDependency && !scopes.has(service.scope ?? undefined) &&
                !routes.some(route => route?.serviceKey === service.key)) continue;
            const current = await inspectSiteIdentity(configuration, identity, this.registry, manager);
            result.push({ origin: configuration.origin, version, state: current?.binding === identity.binding ? "active" : "stale" });
        }
        return result;
    }

    async assertSiteIdentityContinuity(configurations: PortalDomainConfiguration[], manager: EntityManager) {
        for (const config of configurations) {
            const identity = config.identity!;
            const current = await inspectSiteIdentity(config, identity, this.registry, manager);
            if (current?.binding !== identity.binding)
                throw new ConflictException("PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL: " + config.origin);
        }
    }

    async storefrontHandoffSnapshot(zone: NonNullable<Awaited<ReturnType<ServiceRegistryService["portalZone"]>>>,
        manager: EntityManager) {
        const revisions = await this.latest(manager);
        const affected: { host: string; version: number }[] = [];
        const destinations: StorefrontHandoffDestination[] = [];
        const assetsToAdd = new Map<string, PortalMappingInput[]>();
        const blockers: string[] = [];
        const rebindBlockers: string[] = [];
        const root = routeStaticRoot(zone.pattern);
        for (const { host, version, configuration } of revisions) {
            const mounts = [configuration.defaultApp, ...configuration.mounts].filter((mount): mount is PortalMount => !!mount);
            const matching = mounts.filter(mount => mount.zoneKey === zone.row.key);
            const delegation = configuration.protocolDelegations?.some(item => item.zoneKey === zone.row.key);
            if (!matching.length && !delegation) continue;
            affected.push({ host, version });
            if (configuration.identity || delegation)
                rebindBlockers.push("PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL: " + configuration.origin);
            if (matching.some(mount => mount.contract !== zone.contract ||
                (!mount.preservePath && portalPathSuffix(mount.targetPrefix ?? mount.path, root) === null)))
                blockers.push("COMMERCE_HANDOFF_MOUNT_CHANGED: " + configuration.origin);
            if (matching.some(mount => mount.companion))
                rebindBlockers.push("COMMERCE_HANDOFF_EXPLICIT_ASSET_REQUIRED: " + configuration.origin);
            if (!configuration.enabled) continue;
            for (const mount of matching) {
                if (mount.enabled === false || mount.kind !== "page" || mount.exact || portalOriginalPath(mount, mount.path) !== root)
                    continue;
                const base = mount.path === "/" ? "" : mount.path;
                const paths = [mount.path, ...["orders", "subscriptions", "config.json"].map(path => base + "/" + path),
                    base + "/orders/*", base + "/subscriptions/*"];
                const aliases = configuration.aliases.map(alias => alias.exact ? alias.path : portalPrefixPattern(alias.path));
                const assetPath = base + "/assets";
                const assetPattern = portalPrefixPattern(assetPath);
                const overlaps = (candidate: string, patterns: string[]) => patterns.some(pattern => routePatternsOverlap(candidate, pattern));
                // Default fallback does not shadow an explicit mount. Other explicit destinations
                // can take a concrete order deep link even when the collection URL still resolves.
                if (aliases.some(alias => overlaps(alias, [...paths, assetPattern])) ||
                    configuration.mounts.some(other => other !== mount && overlaps(other.pattern, paths))) {
                    blockers.push("COMMERCE_HANDOFF_DOMAIN_PATH_OWNED: " + configuration.origin + mount.path);
                    continue;
                }
                const assetMounts = configuration.mounts.filter(other => other !== mount && routePatternsOverlap(other.pattern, assetPattern));
                if (!assetMounts.length) {
                    const additions = assetsToAdd.get(host) ?? [];
                    additions.push({ kind: "asset", path: assetPath, zoneKey: "commerce-assets-" + zone.row.id });
                    assetsToAdd.set(host, additions);
                } else {
                    const asset = assetMounts.length === 1 && assetMounts[0];
                    const target = asset && await this.registry.portalZone(asset.zoneKey, manager);
                    if (!asset || !target || asset.path !== assetPath || asset.exact || asset.enabled === false ||
                        asset.kind !== "asset" || asset.contract !== target.contract || !target.row.portalAsset ||
                        target.target.id !== zone.target.id || target.basePath !== "/storefront/assets" ||
                        portalOriginalPath(asset, assetPath) !== routeStaticRoot(target.pattern)) {
                        blockers.push("COMMERCE_HANDOFF_DOMAIN_ASSET_OWNED: " + configuration.origin + assetPath);
                        continue;
                    }
                }
                const registration = configuration.identity;
                const identity = registration?.api?.zoneKey === zone.row.key && registration.api.prefix === mount.path &&
                    (await inspectSiteIdentity(configuration, registration, this.registry, manager))?.binding === registration.binding
                    ? registration : undefined;
                const api = identity?.api;
                const apiTarget = api && await this.registry.resolveGatewayTarget(api.scope, "publicApi", manager);
                const orderAccess = api?.scope === "commerce" && apiTarget?.serviceKey === zone.target.key && apiTarget.basePath === "/public" &&
                    allowedSiteApi(api, "GET", `/api/${api.scope}/v1/apps/${api.appKey}/orders/receipt`);
                const subscriptionAccess = api && allowedSiteApi(api, "GET", `/api/${api.scope}/v1/apps/${api.appKey}/subscriptions/receipt`);
                destinations.push({ origin: configuration.origin, prefix: mount.path, version,
                    ...(identity && api && orderAccess && subscriptionAccess && { identity: {
                        appKey: api.appKey, applicationKey: identity.applicationKey,
                        realmKey: identity.realmKey, binding: identity.binding,
                    } }) });
            }
        }
        return { affected, destinations, assetsToAdd, blockers, rebindBlockers,
            revisions: revisions.map(({ host, version }) => ({ host, version })) };
    }

    /** Recompile approved mounts in the same transaction as an in-place directory migration. */
    async rebindEntryMounts(previous: ReadonlyMap<string, { contract: string; root: string }>, actor: string, manager: EntityManager,
        additions?: ReadonlyMap<string, PortalMappingInput[]>) {
        const changed = new Map<string, { previous: { contract: string; root: string }; root: string; disabledId?: number }>();
        for (const [key, old] of previous) {
            const zone = await this.registry.portalZone(key, manager, true);
            if (zone && zone.contract !== old.contract)
                changed.set(key, { previous: old, root: routeStaticRoot(zone.pattern), ...(!zone.row.enabled && { disabledId: zone.row.id }) });
        }
        for (const revision of await this.latest(manager)) {
            const config = revision.configuration;
            const mounts = [config.defaultApp, ...config.mounts].filter((mount): mount is PortalMount => Boolean(mount));
            const touchesMounts = mounts.some(item => changed.has(item.zoneKey));
            // The directory approver cannot re-authorize a changed browser trust boundary.
            if ((config.identity && mounts.some(item => previous.has(item.zoneKey))) ||
                config.protocolDelegations?.some(item => changed.has(item.zoneKey)))
                throw new ConflictException("PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL: " + config.origin);
            if (!touchesMounts) continue;
            const rebase = (mount: PortalMount) => {
                const next = changed.get(mount.zoneKey);
                if (!next) return mount;
                const suffix = portalPathSuffix(mount.targetPrefix ?? mount.path, next.previous.root);
                if (mount.contract !== next.previous.contract || suffix === null)
                    throw new ConflictException("PORTAL_ZONE_CONTRACT_CHANGED: " + mount.zoneKey);
                if (mount.preservePath && next.previous.root === next.root) return mount;
                const targetPrefix = (next.root === "/" ? "" : next.root) + (suffix === "/" ? "" : suffix);
                return { ...mount, preservePath: false, targetPrefix: targetPrefix || "/" };
            };
            // Compile the saved mount against its future enabled state, inside this transaction only.
            const rows = manager.getRepository(ServiceRegistryEntity);
            const disabled = mounts.flatMap(mount => {
                const id = changed.get(mount.zoneKey)?.disabledId;
                return id === undefined ? [] : [id];
            });
            if (disabled.length) await rows.update(disabled, { enabled: true });
            const updated = await this.configuration({ ...config, defaultApp: config.defaultApp && rebase(config.defaultApp),
                mounts: [...config.mounts.map(rebase), ...(additions?.get(revision.host) ?? [])] }, manager);
            if (disabled.length) await rows.update(disabled, { enabled: false });
            await this.append(updated, revision, actor, "publish", manager);
        }
    }

    private async destination(mount: PortalMount | null, path: string, product = false) {
        if (!mount) return { kind: "site" as const };
        const zone = await this.liveZone(mount);
        if (!zone) return { kind: "error" as const, status: 503 };
        const route = this.zoneRoute(mount, zone, path, product);
        if (!route) return { kind: "error" as const, status: 404 };
        return { kind: "zone" as const, route, zone, mount, originalPrefix: mount.targetPrefix ?? route.mountRoot };
    }

    private zoneRoute(mount: PortalMount, zone: NonNullable<Awaited<ReturnType<PortalDomainService["liveZone"]>>>, path: string, product = false) {
        const original = portalOriginalPath(mount, path);
        if (zone.row.portalAsset && mount.kind !== "asset") return null;
        if (!original || !product && !isPortalPathAllowed(decodeURIComponent(original), isInternalAppPath(zone.pattern.raw))) return null;
        return this.registry.resolvePortalZone(zone, original, mount.companion);
    }

    private async liveZone(mount: PortalMount) {
        if (mount.enabled === false) return null;
        const entry = await this.registry.portalZone(mount.zoneKey);
        return entry?.contract === mount.contract ? entry : null;
    }

    private async configuration(raw: unknown, manager: EntityManager, historical = false,
        previous?: PortalDomainConfiguration): Promise<PortalDomainConfiguration> {
        const input = portalInput(raw);
        const origin = configuredPortalOrigin(input.origin);
        const capabilities = portalArray(input.capabilities);
        if (!capabilities.every((value): value is PortalCapability => portalCapabilities.includes(value as PortalCapability)))
            throw new BadRequestException("PORTAL_CAPABILITY_INVALID");
        if (!Object.prototype.hasOwnProperty.call(input, "defaultApp")) throw new BadRequestException("PORTAL_DEFAULT_REQUIRED");
        const compile = async (value: unknown) => {
            const mapping = await this.mapping(value, manager);
            const existing = previous?.mounts.find(item => item.path === mapping.path && item.zoneKey === mapping.zoneKey &&
                item.kind === mapping.kind && item.targetPrefix === mapping.targetPrefix &&
                item.preservePath === mapping.preservePath && item.companion === mapping.companion &&
                Boolean(item.exact) === Boolean(mapping.exact));
            if (mapping.enabled === false && existing) return { ...existing, enabled: false, preferred: false };
            const mount = await this.mount(mapping, manager);
            if (historical && portalInput(value).contract !== mount.contract) throw new ConflictException("PORTAL_ZONE_CONTRACT_CHANGED");
            return mount;
        };
        const enabled = input.enabled !== false;
        if (input.sharedSiteAssets !== undefined && typeof input.sharedSiteAssets !== "boolean") {
            throw new BadRequestException("PORTAL_CONFIGURATION_INVALID");
        }
        const sharedSiteAssetsSetting = input.sharedSiteAssets === false ? false : undefined;
        const defaultApp = input.defaultApp === null ? null : await compile(input.defaultApp);
        if (defaultApp && (defaultApp.path !== "/" || defaultApp.kind !== "page" || defaultApp.enabled === false || defaultApp.exact))
            throw new BadRequestException("PORTAL_DEFAULT_INVALID");
        if (defaultApp) {
            const zone = await this.registry.portalZone(defaultApp.zoneKey, manager);
            const path = portalOriginalPath(defaultApp, "/");
            if (!path || !zone || !matchRoutePattern(zone.pattern, path)) throw new BadRequestException("PORTAL_DEFAULT_ROOT_UNAVAILABLE");
        }
        const mounts = await Promise.all(portalArray(input.mounts).map(compile));
        const shapes = new Set<string>();
        for (const mount of mounts) {
            const pattern = parseRoutePattern(mount.pattern)!;
            if (shapes.has(pattern.shape)) throw new ConflictException("PORTAL_PATH_CONFLICT: " + mount.path);
            if (mounts.some(other => other !== mount && (mount.kind === "asset" || other.kind === "asset") &&
                other.zoneKey !== mount.zoneKey && routePatternsOverlap(pattern.raw, other.pattern)))
                throw new ConflictException("PORTAL_RESOURCE_CONFLICT: " + mount.path);
            shapes.add(pattern.shape);
        }
        const aliases = portalArray(input.aliases).map(portalAlias);
        const protectedPaths = portalArray(input.protectedPaths).map(path => portalStaticPath(path));
        const publicReads = portalArray(input.publicReads).map(value => {
            if (typeof value !== "string" || !/^\/api\/[a-z][a-z\d-]{0,49}(?:\/[a-zA-Z0-9_-]+)+$/.test(value))
                throw new BadRequestException("PORTAL_PUBLIC_READ_INVALID");
            return value;
        });
        const publicApis = portalArray(input.publicApis).map(portalPublicApiRule);
        const publicApiKeys = new Set<string>();
        for (const rule of publicApis) {
            const parsed = parsePortalPublicApiPath(rule.path)!;
            const key = `${rule.scope}:${parsed.shape}`;
            if (publicApiKeys.has(key)) throw new ConflictException("PORTAL_PUBLIC_API_CONFLICT: " + rule.scope + rule.path);
            publicApiKeys.add(key);
            if (enabled) {
                const target = await this.registry.resolveGatewayTarget(rule.scope, "publicApi", manager);
                if (!target) throw new BadRequestException("PORTAL_PUBLIC_API_UNAVAILABLE: " + rule.scope);
            }
        }
        const protocolDelegationInputs = portalArray(input.protocolDelegations);
        const protocolDelegations: PortalProtocolDelegation[] = [];
        const delegationKeys = new Set<string>();
        for (const rawDelegation of protocolDelegationInputs) {
            const delegationInput = portalProtocolDelegationInput(rawDelegation);
            const key = `${delegationInput.method}:${delegationInput.path}`;
            if (delegationKeys.has(key)) throw new ConflictException("PORTAL_PROTOCOL_DELEGATION_CONFLICT: " + delegationInput.path);
            delegationKeys.add(key);
            const compiled = await this.compileProtocolDelegation(delegationInput, manager);
            if (historical && portalInput(rawDelegation).contract !== compiled.contract) {
                throw new ConflictException("PORTAL_ZONE_CONTRACT_CHANGED");
            }
            protocolDelegations.push(compiled);
        }
        const productCookies = input.productCookies;
        if (productCookies !== undefined) {
            if (!defaultApp || mounts.length || aliases.length || protectedPaths.length || publicReads.length ||
                publicApis.length || protocolDelegations.length || capabilities.some(item => item !== "upgrade") ||
                !Array.isArray(productCookies) || productCookies.length > 32 ||
                !productCookies.every(name => typeof name === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(name) &&
                    !/^(?:__Host-mosaic-|_mosaic_site_|mosaic_|clientAccessToken$|clientRefreshToken$|authPendingLink$)/i.test(name)))
                throw new BadRequestException("PORTAL_PRODUCT_INVALID");
        }
        const configuration: PortalDomainConfiguration = {
            ...(Array.isArray(productCookies) && { productCookies }),
            origin,
            enabled,
            capabilities,
            ...(sharedSiteAssetsSetting === false && { sharedSiteAssets: false }),
            defaultApp,
            mounts,
            aliases,
            protectedPaths,
            publicReads,
            ...(publicApis.length > 0 && { publicApis }),
            ...(protocolDelegations.length > 0 && { protocolDelegations }),
        };
        const aliasKeys = new Set<string>();
        for (const alias of aliases) {
            const key = JSON.stringify([alias.path, alias.exact]);
            if (aliasKeys.has(key)) throw new ConflictException("PORTAL_ALIAS_CONFLICT: " + alias.path);
            aliasKeys.add(key);
            if (!enabled) continue;
            if (alias.origin === this.primaryOrigin()) {
                if (!alias.exact || !await this.primaryPage(alias.destination))
                    throw new BadRequestException("PORTAL_ALIAS_TARGET_INVALID");
                continue;
            }
            const target = alias.origin === origin ? configuration : (await this.current(alias.origin, manager))?.configuration;
            const validTarget = target?.enabled && target.origin === alias.origin;
            const targetMount = target && (portalMountFor(target.mounts, alias.destination) ?? target.defaultApp);
            const original = targetMount && portalOriginalPath(targetMount, alias.destination);
            const destinationZone = targetMount?.enabled !== false && targetMount
                ? await this.registry.portalZone(targetMount.zoneKey, manager) : null;
            if (!validTarget || target.aliases.some(rule => rule.exact ? rule.path === alias.destination
                : portalPathSuffix(alias.destination, rule.path) !== null) ||
                (targetMount && (!original || !destinationZone || destinationZone.contract !== targetMount.contract ||
                    targetMount.kind !== "page" || !matchRoutePattern(destinationZone.pattern, original) ||
                    !alias.exact && targetMount.exact ||
                    !alias.exact && !matchRoutePattern(destinationZone.pattern, original.replace(/\/$/, "") + "/path")))) {
                throw new BadRequestException("PORTAL_ALIAS_TARGET_INVALID");
            }
        }
        if (enabled) await this.validatePreferences(configuration, manager);
        return configuration;
    }

    private async validatePreferences(config: PortalDomainConfiguration, manager: EntityManager) {
        const selected = new Set<string>();
        const preferences = [config.defaultApp, ...config.mounts].filter((item): item is PortalMount => !!item?.preferred);
        if (!preferences.length) return;
        const { logicalEntries, zones } = await this.registry.portalDirectory(manager);
        for (const mount of preferences) {
            const zone = zones.get(mount.zoneKey);
            const root = zone && this.registry.resolvePortalZone(zone, portalOriginalPath(mount, mount.path) ?? "");
            const choice = this.selectRoute(config, { path: mount.path, search: "", reserved: null }, "GET");
            if (mount.kind !== "page" || mount.enabled === false || mount.exact || !root?.mountRoot ||
                root.mountRoot !== portalOriginalPath(mount, mount.path) ||
                !isInternalAppPath(root.mountRoot) &&
                    findBestRouteMatch(root.mountRoot, logicalEntries, { includePrimaryRendererAssets: true })?.key !== mount.zoneKey ||
                choice.kind !== "mount" || choice.mount !== mount ||
                !isPortalIndexable(root.mountRoot, true) || !isPortalIndexable(mount.path))
                throw new BadRequestException("PORTAL_PREFERRED_MOUNT_INVALID");
            if (selected.has(mount.zoneKey)) throw new ConflictException("PORTAL_PREFERRED_CONFLICT: " + mount.zoneKey);
            selected.add(mount.zoneKey);
        }
        for (const { configuration: other, host } of await this.latest(manager)) {
            if (host === new URL(config.origin).host || !other.enabled) continue;
            for (const mount of [other.defaultApp, ...other.mounts]) {
                if (mount?.preferred && selected.has(mount.zoneKey))
                    throw new ConflictException("PORTAL_PREFERRED_CONFLICT: " + mount.zoneKey);
            }
        }
    }

    private async mapping(value: unknown, manager: EntityManager): Promise<PortalMappingInput> {
        const input = portalInput(value);
        if (input.entryName === undefined) return portalMapping(input);
        if (input.kind !== "page" || input.zoneKey !== undefined ||
            typeof input.entryName !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(input.entryName))
            throw new BadRequestException("PORTAL_ZONE_INVALID");
        const zoneKey = await this.registry.namedPageKey(input.entryName, manager);
        if (!zoneKey) throw new BadRequestException("PORTAL_ZONE_UNAVAILABLE");
        return portalMapping({ ...input, zoneKey });
    }

    private async mount(mapping: PortalMappingInput, manager: EntityManager): Promise<PortalMount> {
        const entry = await this.registry.portalZone(mapping.zoneKey, manager);
        if (!entry) throw new BadRequestException("PORTAL_ZONE_UNAVAILABLE: " + mapping.zoneKey);
        if (entry.row.portalAsset && mapping.kind !== "asset")
            throw new BadRequestException("PORTAL_RESOURCE_MOUNT_REQUIRED");
        const companion = !entry.row.portalAsset && !entry.row.pageEntryName && entry.pattern.assetCompanion;
        const pattern = mapping.companion && companion
            ? parseRoutePattern(companion)
            : mapping.companion ? null : entry.pattern;
        if (!pattern) throw new BadRequestException("PORTAL_RESOURCE_UNAVAILABLE");
        const firstDynamicSegment = pattern.segments.findIndex(segment => segment.kind !== "static");
        const staticSegments = firstDynamicSegment === -1 ? pattern.segments : pattern.segments.slice(0, firstDynamicSegment);
        const staticPrefix = "/" + staticSegments.map(segment => segment.value).join("/");
        const targetPrefix = mapping.targetPrefix ?? staticPrefix;
        if (isInternalAppPath(targetPrefix) && (!entry.row.pageEntryName && !entry.row.portalAsset || !isInternalAppPath(pattern.raw) ||
            mapping.preservePath || portalPathSuffix(targetPrefix, staticPrefix) === null))
            throw new BadRequestException("PORTAL_ZONE_PATH_INVALID");
        if (mapping.exact) {
            if (!matchRoutePattern(pattern, targetPrefix)) throw new BadRequestException("PORTAL_ZONE_PATH_INVALID");
        } else if (mapping.preservePath && mapping.path !== staticPrefix || !mapping.preservePath && !matchRoutePattern(pattern, targetPrefix) &&
            !routePatternsOverlap(pattern.raw, portalPrefixPattern(targetPrefix)))
            throw new BadRequestException("PORTAL_ZONE_PATH_INVALID");
        if (mapping.path === "/" && mapping.kind === "asset" && !mapping.preservePath)
            throw new BadRequestException("PORTAL_ASSET_PATH_REQUIRED");
        const { targetPrefix: _inputPrefix, ...fields } = mapping;
        return {
            ...fields,
            ...(!mapping.preservePath ? { targetPrefix } : {}),
            pattern: mapping.exact ? mapping.path : mapping.preservePath ? pattern.raw : portalPrefixPattern(mapping.path),
            contract: entry.contract,
        };
    }

    private async compileProtocolDelegation(
        input: PortalProtocolDelegationInput,
        manager: EntityManager,
    ): Promise<PortalProtocolDelegation> {
        const entry = await this.registry.portalZone(input.zoneKey, manager);
        if (!entry) throw new BadRequestException("PORTAL_ZONE_UNAVAILABLE: " + input.zoneKey);
        const firstDynamicSegment = entry.pattern.segments.findIndex(segment => segment.kind !== "static");
        const staticSegments = firstDynamicSegment === -1 ? entry.pattern.segments : entry.pattern.segments.slice(0, firstDynamicSegment);
        const staticPrefix = "/" + staticSegments.map(segment => segment.value).join("/");
        const defaultTargetPath = staticPrefix === "/" ? input.path : staticPrefix + input.path;
        const targetPath = input.targetPath ?? defaultTargetPath;
        if (targetPath !== defaultTargetPath) {
            try {
                portalStaticPath(targetPath, isInternalAppPath(entry.pattern.raw));
            } catch {
                throw new BadRequestException("PORTAL_PROTOCOL_DELEGATION_INVALID");
            }
        }
        if (!matchRoutePattern(entry.pattern, targetPath)) {
            throw new BadRequestException("PORTAL_PROTOCOL_DELEGATION_INVALID");
        }
        return {
            method: input.method,
            path: input.path,
            zoneKey: input.zoneKey,
            targetPath,
            contract: entry.contract,
        };
    }

    private version(value: unknown): number {
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
            throw new BadRequestException("PORTAL_VERSION_REQUIRED");
        return value;
    }

    private async checkVersion(origin: string, expected: unknown, manager: EntityManager) {
        const previous = await this.current(origin, manager);
        if ((previous?.version ?? 0) !== this.version(expected)) throw new ConflictException("PORTAL_VERSION_CHANGED");
        return previous;
    }

    private async append(configuration: PortalDomainConfiguration, current: PortalDomainRevision | undefined,
        actor: string, action: PortalDomainRevision["action"], manager: EntityManager) {
        const repo = manager.getRepository(PortalDomainRevision);
        const primaryOrigin = this.primaryOrigin();
        if (primaryOrigin && new URL(primaryOrigin).host === new URL(configuration.origin).host)
            throw new ConflictException("PORTAL_PRIMARY_ORIGIN_MANAGED_BY_DEPLOYMENT");
        if (action !== "register-identity" && action !== "withdraw-identity") {
            // A management payload or historical revision must never supply its own identity grants.
            delete configuration.identity;
            const registration = current?.configuration.identity;
            if (registration && configuration.enabled && !configuration.productCookies) {
                const live = await inspectSiteIdentity(configuration, registration, this.registry, manager);
                if (live?.binding === registration.binding) configuration.identity = registration;
            }
        }
        if (configuration.enabled) {
            // Host-only cookies still span ports. No anonymous sibling may share a registered hostname.
            const url = new URL(configuration.origin);
            if (configuration.identity && primaryOrigin && new URL(primaryOrigin).hostname === url.hostname)
                throw new ConflictException("PORTAL_IDENTITY_HOST_CONFLICT");
            for (const { host, configuration: other } of await this.latest(manager)) {
                if (host !== url.host && other.enabled && (other.identity || configuration.identity) &&
                    new URL(other.origin).hostname === url.hostname)
                    throw new ConflictException("PORTAL_IDENTITY_HOST_CONFLICT");
            }
        }
        const row = repo.create({
            host: new URL(configuration.origin).host,
            version: (current?.version ?? 0) + 1,
            configuration,
            actor,
            action,
            recordedAt: new Date().toISOString(),
        });
        await repo.insert(row);
        return row;
    }

    primaryOrigin() {
        return normalizePortalOrigin(process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.SITE_PUBLIC_URL);
    }

    private async primaryPage(path: string) {
        if (!isPortalIndexable(path)) return false;
        const route = await this.registry.matchZonePage(path);
        if (!route || route === "disabled") return false;
        const zone = await this.registry.portalZone(route.key);
        return Boolean(zone && zone.pattern.raw !== "/*" && matchRoutePattern(zone.pattern, path));
    }

    private async write<T>(write: (manager: EntityManager) => Promise<T>) {
        try {
            return await serviceRegistrationTransaction(this.revisions.manager, write);
        } catch (error) {
            if (["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_PRIMARYKEY", "SQLITE_CONSTRAINT_UNIQUE"].includes(error?.driverError?.code))
                throw new ConflictException("PORTAL_VERSION_CHANGED");
            throw error;
        }
    }
}
