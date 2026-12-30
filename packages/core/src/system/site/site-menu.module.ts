import { BadRequestException, Body, ConflictException, Controller, Get, Header, Injectable, Module, Put, Query } from "@nestjs/common";
import { InjectRepository, TypeOrmModule } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { parseSiteMenuHref, parseSiteMenuItems, type SiteMenuLink } from "@mosaic-base/site-contract";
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
        return { ...menu, entries, primaryOrigin: this.domains?.primaryOrigin() };
    }

    private async targets(items: ReturnType<typeof parseSiteMenuItems>) {
        const bound = items.filter(item => item.zoneKey);
        const targets = bound.length ? await this.domains!.links(bound) : [];
        let index = 0;
        const primary = this.domains?.primaryOrigin();
        return items.map(item => {
            if (!item.zoneKey) return item.href;
            const target = targets[index++];
            if (!target) return null;
            try { return parseSiteMenuHref(target); }
            catch {
                return primary?.startsWith("http://") && target === primary + item.href ? item.href : null;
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
            const href = links[index];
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

        const targets = await this.targets(items);
        if (targets.includes(null) || new Set(targets).size !== items.length) throw new BadRequestException("INVALID_SITE_MENU_TARGET");
        const next = { revision: revision + 1, items };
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
