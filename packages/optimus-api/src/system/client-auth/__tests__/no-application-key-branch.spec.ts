import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

/**
 * 2.1 静态护栏（D1/D4 检验标准）：client-auth 源码中禁止按 applicationKey 字面值做行为分支。
 * 允许的出现位置：归属读取助手（auth-application-domain/auth-entry-domain 的 fail-closed 归一化）、
 * 实体默认列定义、迁移、以及「归属相等比较」（applicationKey === 行.applicationKey 这类同值校验）。
 * 禁止的是把归属字面量当分支条件（=== 'admin-app' / !== "client-app" 决定行为走向）。
 */
describe("无 applicationKey 值分支基线", () => {
    const root = join(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
            const path = join(dir, entry);
            if (statSync(path).isDirectory()) { if (entry !== "__tests__") walk(path); continue; }
            if (path.endsWith(".ts") && !path.endsWith(".spec.ts")) files.push(path);
        }
    };
    walk(root);

    const FORBIDDEN = [
        /===\s*["']admin-app["']/, /!==\s*["']admin-app["']/,
        /["']admin-app["']\s*===/, /["']admin-app["']\s*!==/,
    ];
    // 白名单：归属归一化助手自身的 fail-closed 判定。
    const ALLOWED_FILES = ["auth-application-domain.ts"];

    it("no source file branches on the admin-app literal", () => {
        const offenders: string[] = [];
        for (const file of files) {
            if (ALLOWED_FILES.some((name) => file.endsWith(name))) continue;
            const source = readFileSync(file, "utf8");
            for (const line of source.split("\n")) {
                const code = line.replace(/\/\/.*$/, "").replace(/`[^`]*`/g, "");
                if (FORBIDDEN.some((pattern) => pattern.test(code))) offenders.push(`${file}: ${line.trim()}`);
            }
        }
        expect(offenders).toEqual([]);
    });
});
