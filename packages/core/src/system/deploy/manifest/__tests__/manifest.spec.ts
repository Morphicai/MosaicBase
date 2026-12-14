import { AppManifest, ManifestFieldError, ManifestParseResult, parseAppManifest } from "../manifest";

function errorsOf(result: ManifestParseResult): ManifestFieldError[] {
    if (result.ok === false) return result.errors;
    throw new Error("expected parse failure");
}

function manifestOf(result: ManifestParseResult): AppManifest {
    if (result.ok === true) return result.manifest;
    throw new Error(`expected parse success, got: ${JSON.stringify(result.errors)}`);
}

const VALID = `# mosaic.app.yaml
name: store-survey
domains:
  prod: survey.example.com
  staging: [staging.survey.example.com, preview.survey.example.com]
services:
  - key: web
    source: { type: git, branch: main }
    build: { pack: dockerfile }
    port: 3100
    healthCheck: /healthz
    volumes:
      - { name: data, mount: /app/data }
env:
  DATABASE_URL:     { kind: secret, required: true, note: "应用自有 PG 连接串" }
  INTERNAL_TOKEN:   { kind: generate }
  SURVEY_PAGE_SIZE: { kind: value, default: "20" }
  OPENAI_API_KEY:   { kind: ref, name: "ai-providers/OPENAI_API_KEY" }
`;

describe("parseAppManifest", () => {
    it("合法声明解析成功,部署参数全部来自声明", () => {
        const m = manifestOf(parseAppManifest(VALID));
        expect(m.name).toBe("store-survey");
        expect(m.domains.prod).toEqual(["survey.example.com"]);
        expect(m.domains.staging).toEqual(["staging.survey.example.com", "preview.survey.example.com"]);
        expect(m.services).toHaveLength(1);
        expect(m.services[0].build.pack).toBe("dockerfile");
        expect(m.services[0].volumes).toEqual([{ name: "data", mount: "/app/data" }]);
        expect(m.env.OPENAI_API_KEY).toEqual({ kind: "ref", name: "ai-providers/OPENAI_API_KEY" });
        expect(m.env.INTERNAL_TOKEN).toEqual({ kind: "generate" });
    });

    it("accepts a display name independently of the application identifier", () => {
        expect(manifestOf(parseAppManifest(VALID + 'displayName: " Mosaic Base "\n'))).toMatchObject({
            name: "store-survey", displayName: "Mosaic Base",
        });
        expect(manifestOf(parseAppManifest(VALID))).not.toHaveProperty("displayName");
    });

    it.each(["false", '""', '"two\\nlines"', `"${"a".repeat(129)}"`])("rejects invalid display name %s", value => {
        expect(errorsOf(parseAppManifest(`${VALID}displayName: ${value}\n`))).toEqual([
            expect.objectContaining({ field: "displayName" }),
        ]);
    });

    it("preserves environment ownership independently of domains, including mixed legacy syntax", () => {
        const mixed = parseAppManifest(VALID.replace("domains:", "environments: [prod, dev]\ndomains:"));
        expect(manifestOf(mixed).domains).toEqual({
            prod: ["survey.example.com"], staging: ["staging.survey.example.com", "preview.survey.example.com"], dev: [],
        });
        const withoutDomains = VALID.replace(/domains:[\s\S]*?services:/, "environments: [dev]\nservices:");
        expect(manifestOf(parseAppManifest(withoutDomains)).domains).toEqual({ dev: [] });
        expect(manifestOf(parseAppManifest(withoutDomains.replace("environments: [dev]", "domains: { dev: [] }"))).domains)
            .toEqual({ dev: [] });
    });

    it.each([
        ["http://notes:3100/", "http://notes:3100"], ["http://10.0.1.4", "http://10.0.1.4"],
        ["https://[fd00::1]:9443/", "https://[fd00::1]:9443"], ["https://api.example.test", "https://api.example.test"],
    ])("accepts origin %s", (input, origin) => {
        const yaml = VALID.replace(/domains:[\s\S]*?services:/, `origins: { prod: '${input}' }\nservices:`);
        expect(manifestOf(parseAppManifest(yaml))).toMatchObject({ domains: { prod: [] }, origins: { prod: origin } });
    });

    it.each(["http://x/healthz", "http://x/.", "http://x/?", "http://x/#", "https://user:x@x/",
        "http://x:0", "http://127.1", "http://0x7f000001", "ftp://x", "//x", "http://x%2etest", "http://x:70000"])("rejects origin %s without echoing it", input => {
        const result = parseAppManifest(VALID.replace("services:", `origins: { prod: '${input}' }\nservices:`));
        expect(errorsOf(result)).toContainEqual(expect.objectContaining({ field: "origins" }));
        expect(JSON.stringify(result)).not.toContain(input);
    });

    it("rejects deployment claims for runtime grants or identity", () => {
        expect(errorsOf(parseAppManifest(VALID + 'grants: [{ code: "auth:introspect", reason: "login" }]\n')))
            .toContainEqual(expect.objectContaining({ field: "grants" }));
        expect(errorsOf(parseAppManifest(VALID + '  MOSAIC_DEPLOYMENT_IDENTITY: { kind: value, default: "supplied" }\n')))
            .toContainEqual(expect.objectContaining({ field: "env.MOSAIC_DEPLOYMENT_IDENTITY" }));
    });

    it("多服务声明以「MVP 仅支持单服务」稳定错误拒绝", () => {
        const two = VALID.replace(
            "    volumes:\n      - { name: data, mount: /app/data }\n",
            "    volumes:\n      - { name: data, mount: /app/data }\n  - key: worker\n    source: { type: git, branch: main }\n    build: { pack: dockerfile }\n",
        );
        expect(errorsOf(parseAppManifest(two))).toContainEqual({ field: "services", message: "MVP 仅支持单服务" });
    });

    it("未知字段按不可信输入拒绝并指明字段", () => {
        expect(errorsOf(parseAppManifest(VALID + "hackField: 1\n")))
            .toContainEqual(expect.objectContaining({ field: "hackField" }));
    });

    it("secret 条目带明文值字段被拒(声明文件不存秘密)", () => {
        const errors = errorsOf(parseAppManifest(VALID.replace(
            '{ kind: secret, required: true, note: "应用自有 PG 连接串" }',
            '{ kind: secret, required: true, value: "sk-plaintext" }',
        )));
        expect(errors).toContainEqual(expect.objectContaining({ field: "env.DATABASE_URL.value" }));
    });

    it("ref 缺 name、非法域名、非法 pack 各自给出稳定字段错误", () => {
        const errors = errorsOf(parseAppManifest(VALID
            .replace('{ kind: ref, name: "ai-providers/OPENAI_API_KEY" }', "{ kind: ref }")
            .replace("prod: survey.example.com", "prod: not a domain!")
            .replace("pack: dockerfile", "pack: makefile")));
        const fields = errors.map((e) => e.field);
        expect(fields).toContain("env.OPENAI_API_KEY.name");
        expect(fields).toContain("domains.prod");
        expect(fields).toContain("services[0].build.pack");
    });

    it("YAML 语法错误以稳定错误返回,不抛异常", () => {
        const errors = errorsOf(parseAppManifest("name: [unclosed\n"));
        expect(errors[0].field).toBe("mosaic.app.yaml");
    });
});
