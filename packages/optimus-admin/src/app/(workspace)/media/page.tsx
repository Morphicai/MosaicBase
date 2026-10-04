import { canAny } from "@optimus/permission";
import { Notice } from "@optimus/design-system";
import { requireSession } from "../../../lib/core";
import MediaLibrary from "../../../components/MediaLibrary";
export default async function MediaPage() {
    const { codes } = await requireSession();
    if (!canAny({ type: "admin", codes }, ["platform:file:read"])) return <Notice role="alert">无权限：需要文件读取权限</Notice>;
    return <div className="max-w-6xl"><h1 className="text-3xl font-bold">媒体</h1><p className="mb-8 mt-2 text-muted-foreground">管理图片，明确每个文件的可见性。</p><MediaLibrary canWrite={canAny({ type: "admin", codes }, ["platform:file:write"])} /></div>;
}
