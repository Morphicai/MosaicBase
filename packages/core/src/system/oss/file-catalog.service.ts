import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from "@nestjs/common";
import { Connection, EntityManager } from "typeorm";
import { OssEntity } from "./oss.entity";
import { MediaObject, StorageConnection, StorageRevision } from "./storage.entity";
import { fileKeyDigest, keyFromPublicUrl, publicFileUrl } from "./file-key";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { SiteEntity } from "../site/site.entity";
import { articleMediaUrls } from "../article/utils/content-safety";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { MEDIA_DATABASE, isContentMediaDatabase } from "./media-database";

export interface FileActor { kind: "admin" | "client"; userId: string; account: string; realm?: string; }
export interface ContentMediaReference { kind: "article-version" | "site" | "home-copy" | "promotion-version" | "managed-record" | "metadata-version"; key: string; }

type ContentFileRow = {
    id: string;
    file_key: string;
    status: OssEntity["status"];
    access_type: OssEntity["accessType"];
    connection_state: StorageConnection["state"] | null;
    revision_id: string | null;
    mime_type: string;
};

@Injectable()
export class FileCatalog {
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection, @Optional() private readonly engine?: ContentEngine) {}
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
        if (isContentMediaDatabase(this.db)) {
            const references: { owner_kind: ContentMediaReference["kind"] }[] = await manager.query(
                `SELECT owner_kind FROM op_content_media_reference WHERE file_id = $1 LIMIT 1`, [file.id],
            );
            const kind = references[0]?.owner_kind;
            if (kind === "article-version") throw new ConflictException("MEDIA_REFERENCED_BY_ARTICLE");
            if (kind === "site") throw new ConflictException("MEDIA_REFERENCED_BY_SITE");
            if (kind) throw new ConflictException("MEDIA_REFERENCED_BY_CONTENT");
            return;
        }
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

    /** The lock is also taken by StorageTransactions before changing media state. */
    async lockContentReferences(req: ContentTransaction): Promise<void> {
        if (!isContentMediaDatabase(this.db) || !this.engine) throw new ServiceUnavailableException("CONTENT_MEDIA_UNAVAILABLE");
        const rows = await this.engine.queryTransaction(req, `SELECT id FROM op_storage_policy WHERE id = 'main' FOR UPDATE`);
        if (!rows.length) throw new ServiceUnavailableException("CONTENT_MEDIA_POLICY_UNAVAILABLE");
    }

    async validateContentMedia(req: ContentTransaction, urls: string[], imageUrls: string[] = []): Promise<void> {
        await this.lockContentReferences(req);
        await this.resolveContentFileIds(req, urls, imageUrls);
    }

    /** Public original only. File identity and storage configuration stay on the Core side. */
    async publicContentAsset(key: string, req?: ContentTransaction) {
        const digest = fileKeyDigest(key);
        const statement = `SELECT f.original_name AS name, o."contentType" AS "mimeType",
                c.state AS "storageState", r."revisionId" AS "revisionId"
            FROM op_media_object o JOIN op_sys_oss f ON f.id = o."fileId"
            LEFT JOIN op_storage_connection c ON c."storageId" = f.storage_id
            LEFT JOIN op_storage_revision r ON r."revisionId" = c."activeRevisionId" AND r."storageId" = c."storageId"
            WHERE o."lookupDigest" = $1 AND o."fileKey" = $2 AND o.variant = 'original'
                AND f.status = 'ready' AND f.access_type = 'public'`;
        type Row = { name: string | null; mimeType: string; storageState: string | null; revisionId: string | null };
        const [row] = req ? await this.engine!.queryTransaction<Row>(req, statement, [digest, key])
            : await this.db.query(statement, [digest, key]) as Row[];
        if (!row) return null;
        if (!row.revisionId || !["enabled", "draining"].includes(row.storageState)) throw new ServiceUnavailableException("STORAGE_CONNECTION_UNAVAILABLE");
        return { url: publicFileUrl(key), mimeType: row.mimeType, name: row.name ?? "" };
    }

    async replaceContentReferences(req: ContentTransaction, reference: ContentMediaReference, urls: string[], imageUrls: string[] = []): Promise<void> {
        await this.lockContentReferences(req);
        const fileIds = await this.resolveContentFileIds(req, urls, imageUrls);
        await this.deleteContentReferences(req, reference);
        if (fileIds.length) {
            await this.engine.queryTransaction(req, `INSERT INTO op_content_media_reference (owner_kind, owner_key, file_id)
                SELECT $1, $2, file_id FROM unnest($3::bigint[]) AS ids(file_id)`, [reference.kind, reference.key, fileIds]);
        }
    }

    async removeContentReferences(req: ContentTransaction, reference: ContentMediaReference): Promise<void> {
        await this.lockContentReferences(req);
        await this.deleteContentReferences(req, reference);
    }

    private async deleteContentReferences(req: ContentTransaction, reference: ContentMediaReference) {
        await this.engine.queryTransaction(req, "DELETE FROM op_content_media_reference WHERE owner_kind = $1 AND owner_key = $2", [reference.kind, reference.key]);
    }

    private async resolveContentFileIds(req: ContentTransaction, urls: string[], imageUrls: string[]): Promise<string[]> {
        const imageKeys = new Set(imageUrls.map(keyFromPublicUrl).filter(key => key !== null));
        const keys = [...new Set([...urls.map(keyFromPublicUrl).filter(key => key !== null), ...imageKeys])];
        if (!keys.length) return [];
        const rows = await this.engine.queryTransaction<ContentFileRow>(req, `SELECT file.id::text AS id,
                object."fileKey" AS file_key, object."contentType" AS mime_type, file.status, file.access_type, connection.state AS connection_state,
                revision."revisionId" AS revision_id
            FROM op_media_object object
            JOIN op_sys_oss file ON file.id = object."fileId"
            LEFT JOIN op_storage_connection connection ON connection."storageId" = file.storage_id
            LEFT JOIN op_storage_revision revision ON revision."revisionId" = connection."activeRevisionId"
                AND revision."storageId" = connection."storageId"
            WHERE object."lookupDigest" = ANY($1::text[])`, [keys.map(fileKeyDigest)]);
        const byKey = new Map(rows.map(row => [row.file_key, row]));
        const fileIds = keys.map(key => {
            const file = byKey.get(key);
            if (!file || file.status !== "ready" || file.access_type !== "public") throw new BadRequestException("PUBLIC_READY_MEDIA_REQUIRED");
            if (imageKeys.has(key) && !file.mime_type.startsWith("image/")) throw new BadRequestException("PUBLIC_READY_IMAGE_REQUIRED");
            if (!["enabled", "draining"].includes(file.connection_state) || !file.revision_id) {
                throw new ServiceUnavailableException("STORAGE_CONNECTION_UNAVAILABLE");
            }
            return file.id;
        });
        return [...new Set(fileIds)];
    }
}
