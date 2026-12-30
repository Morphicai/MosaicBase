import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const CMS_SKILL_URI = "mosaic://skills/mosaic-cms/SKILL.md";

@Injectable()
export class McpSkillService {
    private cached?: { content: string; revision: string };

    listResources() {
        const skill = this.load();
        return {
            resources: [{
                uri: CMS_SKILL_URI,
                name: "Mosaic CMS Agent Skill",
                description: "Mosaic Base 自定义模型、内置博客、站点配置、OAuth 与错误恢复的当前指导",
                mimeType: "text/markdown",
                _meta: { revision: skill.revision },
            }],
        };
    }

    readResource(uri: string) {
        const skill = this.load();
        return { contents: [{ uri, mimeType: "text/markdown", text: skill.content, _meta: { revision: skill.revision } }] };
    }

    guidance(scopes: string[]) {
        const skill = this.load();
        const contentRead = scopes.includes("platform:content:read");
        const contentWrite = scopes.includes("platform:content:write");
        const siteRead = scopes.includes("platform:site:read");
        const siteWrite = scopes.includes("platform:site:write");
        const workflows: Array<Record<string, unknown>> = [];
        if (contentRead) workflows.push({
            name: "自定义模型与内置博客",
            steps: [
                "cms_list_models 发现自定义模型和 builtin.blog.* providers",
                "cms_get_model 读取目标 native schema、能力、revision 与 actions",
                "cms_list_records(builtin.blog.category) 获取真实 categoryId",
                ...(contentWrite ? [
                    "cms_create_record 使用 native input + commandId 创建一种语言的内置草稿；双语共享 translationGroup",
                    "cms_get_record 复读后 cms_update_record 使用最新 expectedRevision",
                    "cms_execute_record_action(publish) 使用当前 versionId + expectedRevision",
                ] : ["当前只有读取权限；写入需要 platform:content:write Consent"]),
            ],
        });
        if (siteRead) workflows.push({
            name: "站点配置",
            steps: [
                "cms_get_record(builtin.site.config, _singleton) 读取完整配置与 revisions",
                "cms_get_record(builtin.site.navigation, _singleton) 读取菜单与 revision，首次保存前检查 defaults",
                ...(siteWrite ? [
                    "保留完整 config，通过 cms_update_record 修改展示文案和 SEO",
                    "语言变化先 cms_execute_record_action(preview-language-impact)，再携带 confirmation 更新",
                    "用 cms_update_record 保存完整有序菜单，input 携带 expectedRevision 和 items，未编辑项原样保留 entry、旧 zoneKey 和 labelReference",
                    "新应用链接使用已审批的 mosaic://入口名/路径 或经核对的 entry 绑定。旧 zoneKey 条目需核对原页面归属后显式重新绑定",
                ] : ["当前只有站点读取权限；修改需要 platform:site:write Consent"]),
            ],
        });
        return {
            title: "Mosaic Base CMS Agent 指导",
            skill: { uri: CMS_SKILL_URI, revision: skill.revision, mimeType: "text/markdown", readMethod: "resources/read" },
            workflows,
            rules: [
                "模型 source 由服务端 Registry 决定；不要自报 source 或绕过 native schema",
                "自定义 values 与内置 input 分支不可混用； singleton 固定使用 _singleton",
                "长调用或超时后先查询真实状态，不自动重放可能已完成的写入",
            ],
            recovery: {
                "HTTP 401": "刷新 access token；grant 失效时重新浏览器授权",
                INSUFFICIENT_SCOPE: "重新 Consent 对应 content/site scope，不调用管理 API 绕过",
                CONTENT_ACCESS_DENIED: "检查当前用户业务权限或 per-model grant",
                CONTENT_REVISION_CONFLICT: "cms_get_record 获取最新 revision 后再提交",
                SITE_REVISION_CONFLICT: "重新读取站点完整配置与 presentation/policy revisions",
                SITE_MENU_CHANGED: "重新读取当前菜单与 revision，再合并所需修改",
                CONTENT_CAPABILITY_UNSUPPORTED: "读取 cms_get_model 的 capabilities/actions，改用受支持操作",
            },
        };
    }

    private load() {
        if (this.cached) return this.cached;
        const content = readFileSync(join(__dirname, "assets", "mosaic-cms", "SKILL.md"), "utf8");
        this.cached = { content, revision: createHash("sha256").update(content).digest("hex") };
        return this.cached;
    }
}
