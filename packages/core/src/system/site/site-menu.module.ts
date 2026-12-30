import { BadRequestException, Body, ConflictException, Controller, Get, Header, Injectable, Module, Put, Query } from "@nestjs/common";
import { InjectRepository, TypeOrmModule } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { isDeepStrictEqual } from "node:util";
import { parseSiteMenuHref, parseSiteMenuItems, type SiteMenuLink, type SiteMenuItem } from "@mosaic-base/site-contract";
import { isInternalAppPath, isMosaicPagePath, parseMosaicPageTarget } from "@mosaic-base/common";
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
        const mapped = directory.logicalEntries.flatMap(entry => {
            const row = directory.zones.get(entry.key)?.row;
            return row?.portalVisibility === "mapped-only" && !row.portalAsset ? [{ entry, row }] : [];
        });
        if (mapped.length && this.domains) {
            const targets = await this.domains.links(mapped.map(({ row }) => ({
                zoneKey: row.key, entryId: row.id, href: "/",
            })), undefined, directory);
            entries.push(...mapped.flatMap(({ entry }, index) => {
                try { return parseSiteMenuHref(targets[index]) ? [entry] : []; }
                catch { return []; }
            }));
        }
        const visibleKeys = new Set(entries.map(({ key }) => key));
        const pageEntries = directory.logicalEntries.flatMap(({ key, pathPattern }) => {
            const row = directory.zones.get(key)?.row;
            return row && !row.portalAsset && (row.pageEntryName || (visibleKeys.has(key) && pathPattern !== "/*")) ?
                [{ key, pathPattern, id: row.id, name: row.pageEntryName ?? undefined }] : [];
        });
        return { ...menu, entries, pageEntries, primaryOrigin: this.domains?.primaryOrigin() };
    }

    private async targets(items: SiteMenuItem[]) {
        const bound = items.some(item => item.entry || item.href.startsWith("mosaic://"));
        const literalHref = (href: string) => isInternalAppPath(href.split(/[?#]/, 1)[0]) ? null : href;
        const directory = bound ? await this.services.portalDirectory() : undefined;
        type Link = Parameters<PortalDomainService["links"]>[0][number];
        const requests: Link[] = [];
        const add = (request: Link) => requests.push(request) - 1;
        const prepared = items.map(item => {
            const { href } = item;
            if (item.entry) {
                const zone = directory?.zones.get(item.entry.zoneKey);
                if (!zone || zone.row.id !== item.entry.id || !isMosaicPagePath(href)) return { item };
                return { item, target: add({ href, zoneKey: zone.row.key, entryId: zone.row.id }) };
            }
            // The old key alone cannot prove that this is still the same installation.
            if (item.zoneKey) return { item };
            if (href.startsWith("mosaic://")) {
                const destination = parseMosaicPageTarget(href);
                if (destination?.kind === "home") return { item: { ...item, href: "mosaic://" }, target: add({ href: "/" }) };
                if (destination?.kind !== "entry") return { item };
                const key = directory?.namedEntries.get(destination.name);
                const zone = key && directory?.zones.get(key);
                if (!zone) return { item };
                const next = { ...item, href: destination.path, entry: { zoneKey: zone.row.key, id: zone.row.id } };
                return { item: next, target: add({ href: destination.path, zoneKey: zone.row.key, entryId: zone.row.id }) };
            }
            return { item, literal: literalHref(href) };
        });
        const resolved = requests.length && this.domains ? await this.domains.links(requests, undefined, directory) : [];
        const primary = this.domains?.primaryOrigin();
        return prepared.map(({ item, literal, target }) => {
            if (literal !== undefined) return { item, href: literal };
            const address = target === undefined ? null : resolved[target];
            if (!address) return { item, href: null };
            try { return { item, href: parseSiteMenuHref(address) }; }
            catch {
                return { item, href: primary?.startsWith("http://") && address.startsWith(primary + "/")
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
        const targets = await this.targets(items);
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
