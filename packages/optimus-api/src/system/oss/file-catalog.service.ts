import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { Connection, EntityManager } from "typeorm";
import { OssEntity } from "./oss.entity";
import { MediaObject, StorageConnection, StorageRevision } from "./storage.entity";
import { fileKeyDigest, keyFromPublicUrl, publicFileUrl } from "./file-key";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { SiteEntity } from "../site/site.entity";
import { articleMediaUrls } from "../article/utils/content-safety";

export interface FileActor { kind: "admin" | "client"; userId: string; account: string; realm?: string; }

@Injectable()
export class FileCatalog {
    constructor(private readonly db: Connection) {}
    async byKey(key: string, manager = this.db.manager) {
        const object = await manager.getRepository(MediaObject).findOne({ lookupDigest: fileKeyDigest(key) });
        if (!object || object.fileKey !== key) throw new NotFoundException("MEDIA_NOT_FOUND");
        const file = await manager.getRepository(OssEntity).findOne(object.fileId);
        if (!file) throw new NotFoundException("MEDIA_NOT_FOUND");
        return { file, object };
    }
    async admittedRead(file: OssEntity, actor?: FileActor, manager = this.db.manager) {
        if (file.status === "unbound" || !file.storageId) throw new ServiceUnavailableException({ code: "STORAGE_SETUP_REQUIRED", message: "STORAGE_SETUP_REQUIRED" });
        if (file.status !== "ready") throw new ConflictException("MEDIA_NOT_READY");
        if (file.accessType !== "public") this.assertOwner(file, actor);
        const connection = await manager.getRepository(StorageConnection).findOne(file.storageId);
        const revision = connection?.activeRevisionId ? await manager.getRepository(StorageRevision).findOne(connection.activeRevisionId) : null;
        if (!connection || !["enabled", "draining"].includes(connection.state) || !revision) throw new ServiceUnavailableException({ code: "STORAGE_CONNECTION_UNAVAILABLE", message: "STORAGE_CONNECTION_UNAVAILABLE" });
        return { connection, revision };
    }
    assertOwner(file: OssEntity, actor?: FileActor): void {
        if (!actor || file.ownerKind !== actor.kind || file.userId !== actor.userId || (actor.kind === "client" && (!actor.realm || file.ownerRealm !== actor.realm))) throw new ForbiddenException("MEDIA_OWNER_REQUIRED");
    }
    async project(file: OssEntity, manager = this.db.manager) {
        const connection = file.storageId ? await manager.getRepository(StorageConnection).findOne(file.storageId) : null;
        const objects = await manager.getRepository(MediaObject).find({ fileId: file.id });
        const original = objects.find(item => item.variant === "original"), thumbnail = objects.find(item => item.variant === "thumbnail");
        const route = file.ownerKind === "client" ? "client-content" : "content";
        return { id: file.id, userId: file.userId, userAccount: file.userAccount, accessType: file.accessType, ownerKind: file.ownerKind, ownerRealm: file.ownerRealm, originalName: file.originalName, size: original ? Number(original.size) : file.size, type: original?.contentType ?? file.type, business: file.business, createDate: file.createDate, status: file.status, storageId: file.storageId, storageName: connection?.name ?? null, storageState: connection?.state ?? null, storageProvider: connection?.provider ?? null,
            fileKey: original?.fileKey ?? file.fileKey, url: file.accessType === "public" && original ? publicFileUrl(original.fileKey) : "", thumbnail_url: file.accessType === "public" && thumbnail ? publicFileUrl(thumbnail.fileKey) : "", contentUrl: `/api/files/${file.id}/${route}`, thumbnailContentUrl: thumbnail ? `/api/files/${file.id}/${route}?variant=thumbnail` : null };
    }
    async assertUnreferenced(file: OssEntity, manager: EntityManager): Promise<void> {
        const objects = await manager.getRepository(MediaObject).find({ fileId: file.id });
        const keys = new Set(objects.map(object => object.fileKey));
        const references = (url: string) => {
            try { const key = keyFromPublicUrl(url); return key !== null && keys.has(key); }
            catch { return false; }
        };
        const versions = await manager.getRepository(ArticleVersionEntity).find({ select: ["articleId", "content", "coverImages"] });
        if (versions.some(version => articleMediaUrls(version.content || "", version.coverImages || []).some(references))) throw new ConflictException("MEDIA_REFERENCED_BY_ARTICLE");
        const site = await manager.getRepository(SiteEntity).findOne({ key: "main" });
        if (site && [site.config?.logoUrl, site.config?.seo?.imageUrl].filter(value => typeof value === "string").some(references)) throw new ConflictException("MEDIA_REFERENCED_BY_SITE");
    }
    async validatePublicReferences(urls: string[], manager: EntityManager): Promise<void> {
        for (const url of new Set(urls)) {
            const key = keyFromPublicUrl(url);
            if (key === null) continue;
            let file: OssEntity;
            try { file = (await this.byKey(key, manager)).file; }
            catch (error) { if (error instanceof NotFoundException) throw new BadRequestException("PUBLIC_READY_MEDIA_REQUIRED"); throw error; }
            if (file.status !== "ready" || file.accessType !== "public" || !file.storageId) throw new BadRequestException("PUBLIC_READY_MEDIA_REQUIRED");
            await this.admittedRead(file, undefined, manager);
        }
    }
    async validateContentReferences(content: string, coverImages: string[], manager: EntityManager): Promise<void> {
        await this.validatePublicReferences(articleMediaUrls(content, coverImages), manager);
    }
}
