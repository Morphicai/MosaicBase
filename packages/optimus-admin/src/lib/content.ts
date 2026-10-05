export interface Category {
    id: number;
    name: string;
    code: string;
    description?: string;
    isBuiltIn: boolean;
    parentId?: number;
}
export interface Media {
    id: number;
    fileKey: string;
    storageProvider: string;
    size: number;
    type: string;
    accessType: "public" | "private";
}
export interface ContentVersion {
    id: number;
    versionNumber: number;
    title: string;
    summary: string;
    content: string;
    coverImages: string[];
    seoTitle: string;
    seoDescription: string;
    seoKeywords: string;
    publicationMeta: { slug: string | null; categoryId: number };
}
export interface Article {
    id: number;
    status: "draft" | "published" | "archived";
    /** 该译文的语言；取值来自站点配置声明的启用语言。 */
    language: string;
    /** 译文组标识：同组的各语言译文共享它。 */
    translationGroup: string;
    currentVersionId: number;
    publishedVersionId: number | null;
    currentVersion: ContentVersion;
    category?: Category;
}
export function publicMediaUrl(file: Media) {
    return `/api/proxy/file/${encodeURIComponent(
        file.fileKey,
    )}?provider=${encodeURIComponent(file.storageProvider)}`;
}
export function mediaPreviewUrl(file: Media) {
    return `/console-api/core/files/${file.id}/content`;
}
