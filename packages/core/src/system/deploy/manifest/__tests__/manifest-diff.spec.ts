import { AppManifest } from "../manifest";
import { diffManifests } from "../manifest-diff";

function baseManifest(): AppManifest {
    return {
        name: "store-survey",
        domains: { prod: ["survey.example.com"] },
        services: [{
            key: "web",
            source: { type: "git", branch: "main" },
            build: { pack: "dockerfile" },
            port: 3100,
            healthCheck: "/healthz",
            volumes: [{ name: "data", mount: "/app/data" }],
        }],
        env: { SURVEY_PAGE_SIZE: { kind: "value", default: "20" } },
    };
}

describe("diffManifests", () => {
    it("不变:无审批相关 diff,也不标 otherChanged", () => {
        const diff = diffManifests(baseManifest(), baseManifest());
        expect(diff.approvalRelevant).toBe(false);
        expect(diff.domains).toEqual({ added: [], removed: [] });
        expect(diff.otherChanged).toBe(false);
    });

    it("treats a display name change as presentation metadata", () => {
        const previous = baseManifest();
        expect(diffManifests(previous, { ...previous, displayName: "Store Survey" })).toEqual({
            approvalRelevant: false,
            domains: { added: [], removed: [] },
            otherChanged: true,
        });
    });

    it("删减域名:审批相关;新增域名同样触发", () => {
        const removed = baseManifest();
        removed.domains.prod = [];
        const diffRemove = diffManifests(baseManifest(), removed);
        expect(diffRemove.approvalRelevant).toBe(true);
        expect(diffRemove.domains.removed).toEqual(["prod:survey.example.com"]);

        const added = baseManifest();
        added.domains.prod.push("www.survey.example.com");
        const diffAdd = diffManifests(baseManifest(), added);
        expect(diffAdd.approvalRelevant).toBe(true);
        expect(diffAdd.domains.added).toEqual(["prod:www.survey.example.com"]);
    });

    it("仅构建/env/volumes 变化:不触发再审批,只标 otherChanged", () => {
        const next = baseManifest();
        next.services[0].build.pack = "nixpacks";
        next.services[0].volumes.push({ name: "uploads", mount: "/app/uploads" });
        next.env.SURVEY_PAGE_SIZE = { kind: "value", default: "50" };
        const diff = diffManifests(baseManifest(), next);
        expect(diff.approvalRelevant).toBe(false);
        expect(diff.otherChanged).toBe(true);
    });
});
