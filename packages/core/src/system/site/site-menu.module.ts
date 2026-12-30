import { BadRequestException, Body, ConflictException, Controller, Get, Header, Injectable, Module, Put, Query } from "@nestjs/common";
import { InjectRepository, TypeOrmModule } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { isDeepStrictEqual } from "node:util";
import { parseSiteMenuHref, parseSiteMenuItems, type SiteMenuLink, type SiteMenuItem } from "@mosaic-base/site-contract";
import { isInternalAppPath, isMosaicPagePath, parseMosaicPageTarget, rebasePortalPath, routeStaticRoot } from "@mosaic-base/common";
import { PermResource } from "../../shared/decorators/perm.decorator";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { ResultData } from "../../shared/utils/result";
import { I18nModule } from "../i18n/i18n.module";
import { PublicTextService } from "../i18n/public-text.service";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { PortalDomainService } from "../service-ops/portal-domain.service";
import { SiteMenuEntity } from "./site-menu.entity";

const MAIN_MENU = 1;

@Injectable()
export class SiteMenuService {
    constructor(
        @InjectRepository(SiteMenuEntity) private readonly menus: Repository<SiteMenuEntity>,
        private readonly services: ServiceRegistryService,
        private readonly publicText: PublicTextService,
        private readonly domains?: PortalDomainService,
    ) {}

    async getManaged() {
        const menu = await this.menus.findOne(MAIN_MENU);
        if (menu) return { revision: menu.revision, items: menu.items };
        return { revision: 0, items: null, defaults: await this.services.listZoneRoutes() };
    }

    async editor() {
        const menu = await this.getManaged();
        const directory = await this.services.portalDirectory();
        const entries = [...directory.entries];
        // Binding is explicit. Never populate the default menu from the logical directory.
        const mapped = directory.logicalEntries.filter(entry =>
            directory.zones.get(entry.key)?.row.portalVisibility === "mapped-only");
        if (mapped.length && this.domains) {
            const targets = await this.domains.links(mapped.map(entry => ({
                zoneKey: entry.key, href: entry.pathPattern.replace(/\/\*$/, ""),
            })), undefined, directory);
            entries.push(...mapped.filter((_, index) => {
                try { return Boolean(parseSiteMenuHref(targets[index])); }
                catch { return false; }
            }));
        }
        const namedEntries = [...directory.zones.values()].flatMap(zone => zone?.row.pageEntryName ?
            [{ name: zone.row.pageEntryName, id: zone.row.id, key: zone.row.key }] : []);
        return { ...menu, entries, namedEntries, primaryOrigin: this.domains?.primaryOrigin() };
    }

    private async targets(items: SiteMenuItem[], migrate = false) {
        const bound = items.some(item => item.zoneKey || item.entry || item.href.startsWith("mosaic://"));
        const literalHref = (href: string) => isInternalAppPath(href.split(/[?#]/, 1)[0]) ? null : href;
        if (!bound) return items.map(item => ({ item, href: literalHref(item.href) }));
        const directory = await this.services.portalDirectory();
        type Link = Parameters<PortalDomainService["links"]>[0][number];
        const requests: Link[] = [];
        const add = (request: Link) => requests.push(request) - 1;
        const prepared = items.map(item => {
            const { href } = item;
            if (item.entry) {
                const zone = directory.zones.get(item.entry.zoneKey);
                if (!zone?.row.pageEntryName || zone.row.id !== item.entry.id || !isMosaicPagePath(href)) return { item };
                return { item, target: add({ href, zoneKey: zone.row.key, entryName: zone.row.pageEntryName, entryId: zone.row.id }) };
            }
            if (item.zoneKey) {
                const target = add({ href, zoneKey: item.zoneKey });
                const zone = migrate && directory.zones.get(item.zoneKey);
                const relative = zone && zone.row.pageEntryName && rebasePortalPath(href, routeStaticRoot(zone.pattern), "/");
                if (!isMosaicPagePath(relative)) return { item, target };
                const { zoneKey, ...content } = item;
                const next = { ...content, href: relative, entry: { zoneKey, id: zone.row.id } };
                return { item, target, next, equivalent: add({ href: relative, zoneKey,
                    entryName: zone.row.pageEntryName, entryId: zone.row.id }) };
            }
            if (href.startsWith("mosaic://")) {
                const destination = parseMosaicPageTarget(href);
                if (destination?.kind === "home") return { item: { ...item, href: "mosaic://" }, target: add({ href: "/" }) };
                if (destination?.kind !== "entry") return { item };
                const key = directory.namedEntries.get(destination.name);
                const zone = key && directory.zones.get(key);
                if (!zone) return { item };
                const next = { ...item, href: destination.path, entry: { zoneKey: key, id: zone.row.id } };
                return { item: next, target: add({ href: destination.path, zoneKey: key, entryName: destination.name, entryId: zone.row.id }) };
            }
            return { item, literal: literalHref(href) };
        });
        const resolved = requests.length && this.domains ? await this.domains.links(requests, undefined, directory) : [];
        const primary = this.domains?.primaryOrigin();
        return prepared.map(({ item, literal, target, next, equivalent }) => {
            if (literal !== undefined) return { item, href: literal };
            const address = target === undefined ? null : resolved[target];
            if (!address) return { item, href: null };
            const output = next && address === resolved[equivalent] ? next : item;
            try { return { item: output, href: parseSiteMenuHref(address) }; }
            catch {
                return { item: output, href: primary?.startsWith("http://") && address.startsWith(primary + "/")
                    ? address.slice(primary.length) : null };
            }
        });
    }

    async getPublic(language?: string): Promise<SiteMenuLink[] | null> {
        const menu = await this.menus.findOne(MAIN_MENU);
        if (!menu) return null;
        const [resolved, links] = await Promise.all([
            this.publicText.resolve(menu.items.map(item => item.labelReference ?? null), language), this.targets(menu.items),
        ]);
        const seen = new Set<string>();
        return menu.items.flatMap((item, index) => {
            const label = resolved[index]?.text ?? item.label;
            const labelLocale = resolved[index]?.locale;
            const href = links[index]?.href;
            if (!href || !label || seen.has(href)) return [];
            seen.add(href);
            return [{ href, label, ...(labelLocale && { labelLocale }) }];
        });
    }

    async update(input: unknown) {
        if (!input || typeof input !== "object" || Array.isArray(input) ||
            Object.keys(input).some(key => key !== "expectedRevision" && key !== "items")) {
            throw new BadRequestException("INVALID_SITE_MENU");
        }
        const { expectedRevision: revision, items: submittedItems } = input as Record<string, unknown>;
        if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision >= 2147483647) {
            throw new BadRequestException("INVALID_SITE_MENU");
        }
        let items;
        try { items = parseSiteMenuItems(submittedItems); }
        catch { throw new BadRequestException("INVALID_SITE_MENU"); }

        const current = await this.menus.findOne(MAIN_MENU);
        if ((current?.revision ?? 0) !== revision) throw new ConflictException("SITE_MENU_CHANGED");
        const targets = await this.targets(items, true);
        const retained = [...(current?.items ?? [])];
        const active = new Set<string>();
        for (const { item, href } of targets) {
            if (href) {
                if (active.has(href)) throw new BadRequestException("INVALID_SITE_MENU_TARGET");
                active.add(href);
                continue;
            }
            const index = retained.findIndex(existing => isDeepStrictEqual(existing, item));
            if (index === -1) throw new BadRequestException("INVALID_SITE_MENU_TARGET");
            retained.splice(index, 1);
        }
        const next = { revision: revision + 1, items: targets.map(({ item }) => item) };
        if (revision === 0) {
            try { await this.menus.insert({ id: MAIN_MENU, ...next }); }
            catch (error) {
                if (await this.menus.findOne(MAIN_MENU)) throw new ConflictException("SITE_MENU_CHANGED");
                throw error;
            }
        } else {
            const result = await this.menus.update({ id: MAIN_MENU, revision }, next);
            if (result.affected !== 1) throw new ConflictException("SITE_MENU_CHANGED");
        }
        return next;
    }
}

@Controller("site/menu")
@PermResource("platform:document")
class SiteMenuController {
    constructor(private readonly menu: SiteMenuService) {}

    @Get()
    async get() { return ResultData.ok(await this.menu.editor()); }

    @Put()
    async put(@Body() body: unknown) {
        return ResultData.ok(await this.menu.update(body));
    }
}

@Controller("public/site/menu")
@AllowAnonymous("external")
class PublicSiteMenuController {
    constructor(private readonly menu: SiteMenuService) {}

    @Get()
    @Header("Cache-Control", "no-store")
    async get(@Query("language") language?: string) {
        return ResultData.ok({ items: await this.menu.getPublic(language) });
    }
}

@Module({
    imports: [TypeOrmModule.forFeature([SiteMenuEntity]), I18nModule, ServiceOpsModule],
    providers: [SiteMenuService],
    controllers: [SiteMenuController, PublicSiteMenuController],
    exports: [SiteMenuService],
})
export class SiteMenuModule {}
