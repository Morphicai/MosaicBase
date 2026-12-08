import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { CMS_SKILL_URI, McpSkillService } from "./mcp-skill.service";

describe("MCP Skill and Agent guidance", () => {
    const service = new McpSkillService();

    it("serves one canonical Markdown asset with a stable content revision", () => {
        const source = join(__dirname, "assets", "mosaic-cms", "SKILL.md");
        const projectSkill = join(__dirname, "..", "..", "..", "..", "..", ".agents", "skills", "mosaic-cms", "SKILL.md");
        expect(realpathSync(projectSkill)).toBe(realpathSync(source));
        const content = readFileSync(source, "utf8");
        const listed = service.listResources().resources[0];
        expect(listed.uri).toBe(CMS_SKILL_URI);
        expect(listed._meta.revision).toBe(createHash("sha256").update(content).digest("hex"));
        expect(service.readResource(CMS_SKILL_URI).contents[0].text).toBe(content);
    });

    it("scopes guidance to current content or site authorization", () => {
        const content = service.guidance(["platform:content:read"]);
        expect(content.workflows.map(item => item.name)).toEqual(["自定义模型与内置博客"]);
        const site = service.guidance(["platform:site:read", "platform:site:write"]);
        expect(site.workflows.map(item => item.name)).toEqual(["站点配置"]);
        expect(JSON.stringify(site.workflows[0])).toContain("preview-language-impact");
        expect(service.guidance([]).workflows).toEqual([]);
    });
});
