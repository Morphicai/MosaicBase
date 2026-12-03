import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import { Connection } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { SiteService } from "../site/site.service";
import { NotificationLayoutRevisionEntity, NotificationTemplateRevisionEntity } from "./notification-configuration.entity";
import { messageObject, messageText, messageVariants, validateLayout, validateTemplate } from "./notification-render";
import { lockScene, uniqueViolation } from "./notification-scenes.service";

@Injectable()
export class NotificationTemplatesService {
    constructor(@InjectConnection() private readonly db: Connection, private readonly site: SiteService,
        private readonly logs: OperationLogService) {}

    listTemplates() {
        return serializeSqliteTransaction(this.db, () =>
            this.db.manager.find(NotificationTemplateRevisionEntity, { order: { templateKey: "ASC", revision: "DESC" } }));
    }

    listLayouts() {
        return serializeSqliteTransaction(this.db, () =>
            this.db.manager.find(NotificationLayoutRevisionEntity, { order: { layoutKey: "ASC", revision: "DESC" } }));
    }

    async createLayout(raw: unknown, actor: string) {
        const input = messageObject(raw, ["layoutKey", "header", "footer"]);
        const layoutKey = configKey(input.layoutKey);
        const copy = { header: messageText(input.header, 200, true, true), footer: messageText(input.footer, 1000, true, true) };
        validateLayout(copy);
        const row = await this.write(async manager => {
            const previous = await manager.findOne(NotificationLayoutRevisionEntity, { where: { layoutKey }, order: { revision: "DESC" } });
            const next = manager.create(NotificationLayoutRevisionEntity, {
                id: randomUUID(), layoutKey, revision: (previous?.revision ?? 0) + 1, published: false, ...copy,
            });
            await manager.insert(NotificationLayoutRevisionEntity, next);
            return next;
        });
        await this.audit("layout-draft-created", actor, { revisionId: row.id, layoutKey });
        return row;
    }

    async publishLayout(id: string, actor: string) {
        const row = await this.write(async manager => {
            const result = await manager.update(NotificationLayoutRevisionEntity, { id, published: false }, { published: true });
            if (result.affected !== 1) throw new ConflictException("MESSAGE_LAYOUT_DRAFT_REQUIRED");
            return manager.findOneOrFail(NotificationLayoutRevisionEntity, id);
        });
        await this.audit("layout-published", actor, { revisionId: id });
        return row;
    }

    async createTemplate(raw: unknown, actor: string) {
        const input = messageObject(raw, ["templateKey", "variants", "layoutRevisionId"]);
        const templateKey = configKey(input.templateKey);
        const variants = messageVariants(input.variants, await this.site.enabledLanguages());
        const layoutRevisionId = input.layoutRevisionId == null ? null : messageText(input.layoutRevisionId, 36);
        const row = await this.write(async manager => {
            if (layoutRevisionId && !await manager.findOne(NotificationLayoutRevisionEntity, layoutRevisionId)) {
                throw new NotFoundException("MESSAGE_LAYOUT_UNAVAILABLE");
            }
            const previous = await manager.findOne(NotificationTemplateRevisionEntity, { where: { templateKey }, order: { revision: "DESC" } });
            const next = manager.create(NotificationTemplateRevisionEntity, {
                id: randomUUID(), templateKey, revision: (previous?.revision ?? 0) + 1, published: false, variants, layoutRevisionId,
            });
            await manager.insert(NotificationTemplateRevisionEntity, next);
            return next;
        });
        await this.audit("template-draft-created", actor, { revisionId: row.id, templateKey });
        return row;
    }

    async publishTemplate(id: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["scenes"]);
        const scenes = messageObject(input.scenes ?? {});
        const keys = Object.keys(scenes).sort();
        if (keys.length > 100) throw new BadRequestException("INVALID_MESSAGE_SCENE_SELECTION");
        const row = await this.write(async manager => {
            const template = await manager.findOne(NotificationTemplateRevisionEntity, id);
            if (!template) throw new NotFoundException("MESSAGE_TEMPLATE_NOT_FOUND");
            if (template.layoutRevisionId && !await manager.findOne(NotificationLayoutRevisionEntity, { id: template.layoutRevisionId, published: true })) {
                throw new BadRequestException("MESSAGE_LAYOUT_UNAVAILABLE");
            }
            for (const key of keys) {
                const scene = await lockScene(manager, key);
                if (scene.revision !== scenes[key]) throw new ConflictException("MESSAGE_CONFIGURATION_CHANGED");
                if (!scene.activeBinding) throw new BadRequestException("MESSAGE_SCENE_BINDING_REQUIRED");
                const active = await manager.findOneOrFail(NotificationTemplateRevisionEntity, scene.activeBinding.templateRevisionId);
                if (active.templateKey !== template.templateKey) throw new BadRequestException("MESSAGE_TEMPLATE_IDENTITY_MISMATCH");
                validateTemplate(scene, template);
                const mapping = scene.activeBinding.approvedTemplates;
                if (mapping && (Object.keys(mapping).length !== Object.keys(template.variants).length ||
                    Object.keys(template.variants).some(locale => !Object.hasOwn(mapping, locale)))) {
                    throw new BadRequestException("MESSAGE_PROVIDER_MAPPING_INCOMPLETE");
                }
                scene.activeBinding = { ...scene.activeBinding, id: randomUUID(), templateRevisionId: id };
                scene.revision++;
                await manager.save(scene);
            }
            if (!template.published) {
                const result = await manager.update(NotificationTemplateRevisionEntity, { id, published: false }, { published: true });
                if (result.affected !== 1) throw new ConflictException("MESSAGE_TEMPLATE_PUBLISH_CONFLICT");
            }
            return { ...template, published: true };
        });
        await this.audit("template-published", actor, { revisionId: id, scenes: keys });
        return row;
    }

    private async write<T>(action: Parameters<typeof databaseTransaction<T>>[1]): Promise<T> {
        try { return await databaseTransaction(this.db.manager, action); }
        catch (error) {
            if (uniqueViolation(error)) throw new ConflictException("MESSAGE_TEMPLATE_REVISION_CONFLICT");
            throw error;
        }
    }

    private audit(action: string, actor: string, afterData: Record<string, unknown>) {
        return this.logs.createLog({ module: "messaging", action, description: `Messaging ${action}`, userId: actor, afterData });
    }
}

function configKey(raw: unknown) {
    const key = messageText(raw, 48);
    if (!/^[a-z][a-z0-9-]*$/.test(key)) throw new BadRequestException("INVALID_MESSAGE_TEMPLATE_KEY");
    return key;
}
