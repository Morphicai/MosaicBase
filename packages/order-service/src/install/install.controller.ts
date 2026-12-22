import { Controller, HttpCode, Post } from "@nestjs/common";
import { AllowAnonymous } from "../shared/decorators/auth.decorators";
import { CommerceDatabase, isUniqueViolation } from "../business/commerce/commerce.database";
import { ServiceInstallEntity } from "./entities/service-install.entity";

@Controller()
export class InstallController {
    constructor(private readonly db: CommerceDatabase) {}

    @Post(".well-known/mosaic-install")
    @HttpCode(200)
    @AllowAnonymous("internal")
    async install(): Promise<{ ok: true }> {
        try {
            await this.db.transaction(manager => manager.insert(ServiceInstallEntity, { key: "order-service", installVersion: 1 }));
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
        }
        return { ok: true };
    }
}
