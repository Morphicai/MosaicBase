import { isIP } from "node:net";
import { load as parseYaml, YAMLException } from "js-yaml";
import { DEPLOYMENT_IDENTITY_ENV } from "../../service-ops/manifest/deployment-identity";
import { normalizeDisplayName } from "../apps/application-display-name";

/**
 * `mosaic.app.yaml` 声明契约(方案 v7 §9,openspec app-deploy-manifest)。
 *
 * 人、code agent 与控制面三方共享的仓内声明;按不可信输入严格校验:
 * 未知字段一律拒绝,非法声明以稳定错误(字段路径 + 原因)拒绝。
 * 声明文件不存秘密明文——env 只声明形态(secret/generate/value/ref),
 * 值由平台侧维护(secrets-management)。
 */

export type EnvKind = "secret" | "generate" | "value" | "ref";

export interface EnvEntry {
    kind: EnvKind;
    /** secret/value:是否必须在部署前就绪。 */
    required?: boolean;
    /** 用途备注(文档性,非秘密)。 */
    note?: string;
    /** kind=value:普通值默认值。 */
    default?: string;
    /** kind=ref:密钥管理引用「分组/键」。 */
    name?: string;
}

export interface ManifestVolume {
    name: string;
    mount: string;
}

export type ManifestSource =
    | { type: "git"; url?: string; branch?: string }
    | { type: "git-deploykey"; url?: string; branch?: string }
    | { type: "image"; image: string };

export interface ManifestService {
    key: string;
    source: ManifestSource;
    build: { pack: "nixpacks" | "railpack" | "dockerfile" | "dockercompose" | "static" };
    port?: number;
    healthCheck?: string;
    volumes: ManifestVolume[];
}

export interface AppManifest {
    name: string;
    displayName?: string;
    /** 按环境声明域名(每环境一个或多个)。 */
    domains: Record<string, string[]>;
    origins?: Record<string, string>;
    /** MVP 恰好 1 个服务。 */
    services: ManifestService[];
    env: Record<string, EnvEntry>;
}

/** 稳定错误:字段路径 + 原因,供解析方与 UI 消费。 */
export interface ManifestFieldError {
    field: string;
    message: string;
}

export type ManifestParseResult =
    | { ok: true; manifest: AppManifest }
    | { ok: false; errors: ManifestFieldError[] };

const SAFE_MANIFEST_ROOT_FIELDS = new Set(["(root)", "mosaic.app.yaml", "name", "displayName", "domains", "origins", "environments", "services", "env"]);

/** Keep MCP issue paths useful without copying untrusted YAML mapping keys into the response. */
export function safeManifestIssueField(field: string): string {
    if (SAFE_MANIFEST_ROOT_FIELDS.has(field)) return field;
    if (field.startsWith("domains.")) return "domains";
    if (field.startsWith("origins.")) return "origins";
    if (field.startsWith("env.")) return "env";
    const service = /^services\[(\d+)\](.*)$/.exec(field);
    if (!service) return field === "services" ? "services" : "(root)";
    const base = `services[${service[1]}]`;
    const suffix = service[2];
    if (["", ".key", ".source", ".build", ".port", ".healthCheck", ".volumes"].includes(suffix)) return `${base}${suffix}`;
    if ([".source.type", ".source.url", ".source.branch", ".source.image"].includes(suffix)) return `${base}${suffix}`;
    if (suffix.startsWith(".source.")) return `${base}.source`;
    if (suffix === ".build.pack") return `${base}.build.pack`;
    if (suffix.startsWith(".build.")) return `${base}.build`;
    const volume = /^\.volumes\[(\d+)\](?:\.(name|mount))?$/.exec(suffix);
    if (volume) return `${base}.volumes[${volume[1]}]${volume[2] ? `.${volume[2]}` : ""}`;
    if (suffix.startsWith(".volumes")) return `${base}.volumes`;
    return base;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ENV_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const BUILD_PACKS = ["nixpacks", "railpack", "dockerfile", "dockercompose", "static"];
const SOURCE_TYPES = ["git", "git-deploykey", "image"];

class ErrorCollector {
    readonly errors: ManifestFieldError[] = [];
    add(field: string, message: string) { this.errors.push({ field, message }); }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkUnknownKeys(obj: Record<string, unknown>, allowed: string[], field: string, ec: ErrorCollector) {
    for (const key of Object.keys(obj)) {
        if (!allowed.includes(key)) {
            ec.add(field ? `${field}.${key}` : key, `未知字段(允许:${allowed.join("/")})`);
        }
    }
}

function parseEnvEntry(field: string, raw: unknown, ec: ErrorCollector): EnvEntry | null {
    if (!isPlainObject(raw)) { ec.add(field, "env 条目必须是对象"); return null; }
    const kind = raw.kind;
    if (kind !== "secret" && kind !== "generate" && kind !== "value" && kind !== "ref") {
        ec.add(`${field}.kind`, "kind 必须是 secret/generate/value/ref");
        return null;
    }
    const allowed = ["kind", "note"];
    if (kind === "secret") allowed.push("required");
    if (kind === "value") allowed.push("required", "default");
    if (kind === "ref") allowed.push("name");
    checkUnknownKeys(raw, allowed, field, ec);

    const entry: EnvEntry = { kind };
    if (raw.required !== undefined) {
        if (typeof raw.required !== "boolean") ec.add(`${field}.required`, "required 必须是布尔值");
        else entry.required = raw.required;
    }
    if (raw.note !== undefined) {
        if (typeof raw.note !== "string") ec.add(`${field}.note`, "note 必须是字符串");
        else entry.note = raw.note;
    }
    if (kind === "value" && raw.default !== undefined) {
        if (typeof raw.default !== "string") ec.add(`${field}.default`, "default 必须是字符串");
        else entry.default = raw.default;
    }
    if (kind === "ref") {
        if (typeof raw.name !== "string" || !REF_RE.test(raw.name)) {
            ec.add(`${field}.name`, "ref 必须声明 name=「分组/键」");
        } else {
            entry.name = raw.name;
        }
    }
    return entry;
}

function parseService(raw: unknown, index: number, ec: ErrorCollector): ManifestService | null {
    const field = `services[${index}]`;
    if (!isPlainObject(raw)) { ec.add(field, "service 必须是对象"); return null; }
    checkUnknownKeys(raw, ["key", "source", "build", "port", "healthCheck", "volumes"], field, ec);

    let ok = true;
    if (typeof raw.key !== "string" || !NAME_RE.test(raw.key)) {
        ec.add(`${field}.key`, "key 必须是小写字母/数字/连字符 slug"); ok = false;
    }

    let source: ManifestSource | null = null;
    const rawSource = raw.source;
    if (!isPlainObject(rawSource)) {
        ec.add(`${field}.source`, "source 必须是对象"); ok = false;
    } else {
        const st = rawSource.type;
        const srcField = `${field}.source`;
        checkUnknownKeys(
            rawSource,
            st === "image" ? ["type", "image"] : ["type", "url", "branch"],
            srcField, ec,
        );
        if (!SOURCE_TYPES.includes(st as string)) {
            ec.add(`${srcField}.type`, `type 必须是 ${SOURCE_TYPES.join("/")}`); ok = false;
        } else if (st === "image") {
            if (typeof rawSource.image !== "string" || rawSource.image.length === 0) {
                ec.add(`${srcField}.image`, "image 来源必须声明镜像地址"); ok = false;
            } else {
                source = { type: "image", image: rawSource.image };
            }
        } else {
            const url = rawSource.url;
            if (url !== undefined && (typeof url !== "string" || url.length === 0)) {
                ec.add(`${srcField}.url`, "url 必须是非空字符串"); ok = false;
            }
            const branch = rawSource.branch;
            if (branch !== undefined && (typeof branch !== "string" || branch.length === 0)) {
                ec.add(`${srcField}.branch`, "branch 必须是非空字符串"); ok = false;
            }
            if (ok) {
                source = st === "git"
                    ? { type: "git", url: url as string | undefined, branch: branch as string | undefined }
                    : { type: "git-deploykey", url: url as string | undefined, branch: branch as string | undefined };
            }
        }
    }

    let build: ManifestService["build"] | null = null;
    const rawBuild = raw.build;
    if (!isPlainObject(rawBuild)) {
        ec.add(`${field}.build`, "build 必须是对象"); ok = false;
    } else {
        checkUnknownKeys(rawBuild, ["pack"], `${field}.build`, ec);
        if (!BUILD_PACKS.includes(rawBuild.pack as string)) {
            ec.add(`${field}.build.pack`, `pack 必须是 ${BUILD_PACKS.join("/")}`); ok = false;
        } else {
            build = { pack: rawBuild.pack as ManifestService["build"]["pack"] };
        }
    }

    let port: number | undefined;
    if (raw.port !== undefined) {
        if (typeof raw.port !== "number" || !Number.isInteger(raw.port) || raw.port < 1 || raw.port > 65535) {
            ec.add(`${field}.port`, "port 必须是 1-65535 的整数"); ok = false;
        } else {
            port = raw.port;
        }
    }

    let healthCheck: string | undefined;
    if (raw.healthCheck !== undefined) {
        if (typeof raw.healthCheck !== "string" || !raw.healthCheck.startsWith("/")) {
            ec.add(`${field}.healthCheck`, "healthCheck 必须是以 / 开头的路径"); ok = false;
        } else {
            healthCheck = raw.healthCheck;
        }
    }

    const volumes: ManifestVolume[] = [];
    if (raw.volumes !== undefined) {
        if (!Array.isArray(raw.volumes)) {
            ec.add(`${field}.volumes`, "volumes 必须是数组"); ok = false;
        } else {
            raw.volumes.forEach((v, vi) => {
                const vf = `${field}.volumes[${vi}]`;
                if (!isPlainObject(v)) { ec.add(vf, "volume 必须是对象"); ok = false; return; }
                checkUnknownKeys(v, ["name", "mount"], vf, ec);
                if (typeof v.name !== "string" || !NAME_RE.test(v.name)) {
                    ec.add(`${vf}.name`, "name 必须是小写字母/数字/连字符 slug"); ok = false;
                }
                if (typeof v.mount !== "string" || !v.mount.startsWith("/")) {
                    ec.add(`${vf}.mount`, "mount 必须是绝对路径"); ok = false;
                }
                if (typeof v.name === "string" && typeof v.mount === "string" && v.mount.startsWith("/")) {
                    volumes.push({ name: v.name, mount: v.mount });
                }
            });
        }
    }

    if (!ok || !source || !build) return null;
    return { key: raw.key as string, source, build, port, healthCheck, volumes };
}

/**
 * 解析并严格校验 `mosaic.app.yaml` 文本。
 * 语法错误与结构错误都以稳定错误集返回,不抛异常。
 */
export function parseAppManifest(yamlText: string): ManifestParseResult {
    const ec = new ErrorCollector();
    let doc: unknown;
    try {
        doc = parseYaml(yamlText);
    } catch (err) {
        const message = err instanceof YAMLException ? err.reason : String(err);
        return { ok: false, errors: [{ field: "mosaic.app.yaml", message: `YAML 语法错误:${message}` }] };
    }
    if (!isPlainObject(doc)) {
        return { ok: false, errors: [{ field: "(root)", message: "声明必须是 YAML 对象" }] };
    }
    checkUnknownKeys(doc, ["name", "displayName", "domains", "origins", "environments", "services", "env"], "", ec);

    if (typeof doc.name !== "string" || !NAME_RE.test(doc.name)) {
        ec.add("name", "name 必须是小写字母/数字/连字符 slug");
    }
    const displayName = normalizeDisplayName(doc.displayName) ?? "";
    if (doc.displayName !== undefined && !displayName) {
        ec.add("displayName", "displayName 必须是 1–128 字符的单行文本");
    }

    const domains: Record<string, string[]> = {};
    if (doc.domains !== undefined && !isPlainObject(doc.domains)) {
        ec.add("domains", "domains 必须是「环境 → 域名」映射");
    } else {
        for (const [envKey, value] of Object.entries(doc.domains ?? {})) {
            if (!ENV_KEY_RE.test(envKey)) { ec.add(`domains.${envKey}`, "环境名必须是小写字母/数字/连字符"); continue; }
            const list = Array.isArray(value) ? value : [value];
            const clean: string[] = [];
            for (const d of list) {
                if (typeof d !== "string" || d.length > 255 || !DOMAIN_RE.test(d)) {
                    ec.add(`domains.${envKey}`, `非法域名:${String(d)}`);
                } else {
                    clean.push(d.toLowerCase());
                }
            }
            domains[envKey] = clean;
        }
    }

    const origins: Record<string, string> = {};
    if (doc.origins !== undefined) {
        if (!isPlainObject(doc.origins)) ec.add("origins", "origins 必须是「环境 → HTTP(S) 源站」映射");
        else for (const [env, value] of Object.entries(doc.origins)) {
            const origin = normalizeDeploymentOrigin(value);
            if (!ENV_KEY_RE.test(env) || !origin) ec.add("origins", "源站须为环境对应的绝对 HTTP(S) 源站 URL");
            else {
                origins[env] = origin;
                if (!Object.hasOwn(domains, env)) domains[env] = [];
            }
        }
    }
    if (doc.environments !== undefined) {
        if (!Array.isArray(doc.environments)) ec.add("environments", "environments 必须是环境名数组");
        else for (const env of doc.environments) {
            if (typeof env !== "string" || !ENV_KEY_RE.test(env)) ec.add("environments", "非法环境名");
            else if (!Object.hasOwn(domains, env)) domains[env] = [];
        }
    }
    if (doc.domains === undefined && Object.keys(domains).length === 0)
        ec.add("domains", "须声明部署环境");

    const services: ManifestService[] = [];
    if (!Array.isArray(doc.services)) {
        ec.add("services", "services 必须是数组");
    } else if (doc.services.length === 0) {
        ec.add("services", "至少声明一个服务");
    } else if (doc.services.length > 1) {
        // MVP maxItems:1(spec 稳定错误)
        ec.add("services", "MVP 仅支持单服务");
    } else {
        const service = parseService(doc.services[0], 0, ec);
        if (service) services.push(service);
    }

    const env: Record<string, EnvEntry> = Object.create(null);
    if (doc.env !== undefined) {
        if (!isPlainObject(doc.env)) {
            ec.add("env", "env 必须是「变量名 → 条目」映射");
        } else {
            for (const [name, raw] of Object.entries(doc.env)) {
                if (!ENV_NAME_RE.test(name)) { ec.add(`env.${name}`, "变量名必须是合法标识符"); continue; }
                if (name === DEPLOYMENT_IDENTITY_ENV) { ec.add(`env.${name}`, "变量由部署平台注入"); continue; }
                const entry = parseEnvEntry(`env.${name}`, raw, ec);
                if (entry) env[name] = entry;
            }
        }
    }

    if (ec.errors.length > 0) return { ok: false, errors: ec.errors };
    return {
        ok: true,
        manifest: {
            name: doc.name as string,
            ...(displayName ? { displayName } : {}),
            domains,
            services,
            env,
            ...(Object.keys(origins).length ? { origins } : {}),
        },
    };
}


export function normalizeDeploymentOrigin(value: unknown): string | null {
    if (typeof value !== "string" || value.length > 255) return null;
    const match = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?\/?$/i.exec(value);
    if (!match || match[0] !== value || (match[2] && Number(match[2]) < 1)) return null;
    const host = match[1];
    if (host.startsWith("[")) {
        if (isIP(host.slice(1, -1)) !== 6) return null;
    } else if (!host.replace(/\.$/, "").split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
        return null;
    }
    try {
        const url = new URL(value);
        // WHATWG accepts alternate numeric encodings of IPv4. Only accept the literal address.
        if (isIP(url.hostname) === 4 && host !== url.hostname) return null;
        return url.origin.length <= 255 ? url.origin : null;
    } catch { return null; }
}

export function manifestOrigin(manifest: AppManifest, envName: string): string | undefined {
    return manifest.origins && Object.hasOwn(manifest.origins, envName) ? manifest.origins[envName] : undefined;
}
