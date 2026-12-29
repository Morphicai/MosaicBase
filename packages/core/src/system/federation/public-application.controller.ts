import { Controller, Get, Header, NotFoundException, Param } from "@nestjs/common";
import { Connection } from "typeorm";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { databaseTransaction } from "../../shared/database/transaction";
import { ApplicationDeclarationEntity } from "../service-ops/manifest/application-declaration.entity";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { SLUG } from "./capability-registry.contract";
import { MfProducer, MfRelease } from "./capability-registry.entity";
import { CapabilityRegistry } from "./capability-registry.service";

@Controller("public/apps")
@AnonymousAuth("external")
export class PublicApplicationController {
    constructor(private readonly db: Connection, private readonly registry: CapabilityRegistry) {}

    @Get(":key")
    @Header("Cache-Control", "no-store")
    async get(@Param("key") key: string) {
        if (!SLUG.test(key)) throw new NotFoundException("APPLICATION_NOT_PUBLIC");
        return databaseTransaction(this.db.manager, async tx => {
            const services = tx.getRepository(ServiceRegistryEntity);
            const app = await services.findOne({ where: { key, enabled: true } });
            const source = app && await tx.getRepository(ApplicationDeclarationEntity).findOne(app.id);
            if (!source?.publicEnabled || !source.activeFingerprint) throw new NotFoundException("APPLICATION_NOT_PUBLIC");
            const entries: { type: "page" | "publicApi"; path: string }[] = [];
            const rows = await services.find({ where: { declarationOwnerId: app.id, enabled: true }, order: { key: "ASC" } });
            for (const row of rows) {
                if (row.pathPattern && row.entryType === "zone" && row.portalVisibility !== "mapped-only" &&
                    row.gatewayTargets?.page?.serviceKey === app.key)
                    entries.push({ type: "page", path: row.pathPattern });
                if (row.scope && row.gatewayTargets?.publicApi?.serviceKey === app.key)
                    entries.push({ type: "publicApi", path: `/api/${row.scope}/` });
            }
            const { revision, selected } = await this.registry.view(tx);
            const caps: { id: string; version: string; contractMajor: number; description: string; usage: string }[] = [];
            const producers = await tx.getRepository(MfProducer).find({ where: { owner: String(app.id), official: false }, order: { key: "ASC" } });
            for (const producer of producers) {
                const version = selected[producer.key];
                if (!version) continue;
                const release = await tx.getRepository(MfRelease).findOneOrFail({ producer: producer.key, version });
                for (const cap of release.declaration.capabilities) {
                    if (cap.exposes.browser) caps.push({ id: cap.id, version, contractMajor: cap.major, description: cap.description, usage: cap.usage });
                }
            }
            return { appKey: app.key, name: app.name, registryRevision: revision, entries, browserCapabilities: caps };
        });
    }
}
