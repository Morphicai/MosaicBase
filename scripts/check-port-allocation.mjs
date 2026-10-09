#!/usr/bin/env node

/**
 * Port allocation guardrail.
 *
 * `config/port-allocation.json` is the machine-readable authority. This script
 * deliberately checks the small set of owned startup/registry configuration
 * files instead of grepping the entire repository: archives, generated bundles
 * and tests using `listen(0)` are not application port declarations.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
const allocation = JSON.parse(read("config/port-allocation.json"));

export function validateAllocation(value) {
    const errors = [];
    const claimed = new Map();
    const classes = new Map([
        ["platform", [8080, 8099]],
        ["l2", [8100, 8179]],
        ["demo", [8180, 8199]],
    ]);

    for (const app of value.applications ?? []) {
        const range = classes.get(app.class);
        if (!range) errors.push(`${app.key}: unknown application class ${app.class}`);
        if (!Number.isInteger(app.runtimePort) || app.runtimePort % 2 !== 0) {
            errors.push(`${app.key}: runtimePort must be an even integer`);
        }
        if (app.reservedPort !== app.runtimePort + 1) {
            errors.push(`${app.key}: reservedPort must immediately follow runtimePort`);
        }
        if (range && (app.runtimePort < range[0] || app.reservedPort > range[1])) {
            errors.push(`${app.key}: slot ${app.runtimePort}/${app.reservedPort} is outside ${app.class} range`);
        }
        if (app.localFrontendPort !== undefined && app.localFrontendPort !== app.reservedPort) {
            errors.push(`${app.key}: localFrontendPort must use the reserved port`);
        }
        for (const port of [app.runtimePort, app.reservedPort]) {
            const owner = claimed.get(port);
            if (owner) errors.push(`${app.key}: port ${port} is already claimed by ${owner}`);
            claimed.set(port, app.key);
        }
    }

    const published = new Set((value.applications ?? []).filter((app) => app.productionPublished).map((app) => app.runtimePort));
    const expectedPublished = new Set(value.policy?.productionPublicPorts ?? []);
    if (published.size !== expectedPublished.size || [...published].some((port) => !expectedPublished.has(port))) {
        errors.push("productionPublicPorts must exactly match productionPublished application runtime ports");
    }

    for (const tool of value.developmentTools ?? []) {
        if (!Number.isInteger(tool.hostPort) || tool.hostPort < 8200 || tool.hostPort > 8299) {
            errors.push(`${tool.key}: development tool hostPort must be in 8200-8299`);
        }
        if (claimed.has(tool.hostPort)) errors.push(`${tool.key}: hostPort ${tool.hostPort} collides with ${claimed.get(tool.hostPort)}`);
    }

    return errors;
}

function app(key) {
    const found = allocation.applications.find((entry) => entry.key === key);
    if (!found) throw new Error(`missing allocation for ${key}`);
    return found;
}

function assertMatch(errors, path, expression, message) {
    if (!expression.test(read(path))) errors.push(`${path}: ${message}`);
}

export function serviceBlockFrom(compose, service) {
    const start = compose.indexOf(`  ${service}:\n`);
    if (start === -1) throw new Error(`missing ${service} in docker-compose.prod.yml`);
    const rest = compose.slice(start + 1);
    const next = rest.search(/\n  [A-Za-z0-9_-]+:\n|\nvolumes:\n|\nnetworks:\n/);
    return next === -1 ? rest : rest.slice(0, next);
}

export function validateProductionCompose(compose) {
    const errors = [];
    const caddy = serviceBlockFrom(compose, "caddy");
    const core = serviceBlockFrom(compose, "optimus-core");
    if (!/\$\{ADMIN_PORT:-8080\}:8080/.test(caddy)) errors.push("caddy must be the only admin host mapping on 8080");
    if (!/\$\{NEXT_PUBLIC_PORT:-8086\}:8086/.test(core)) errors.push("optimus-core must publish the C-end entry on 8086");
    for (const service of ["partner-service", "order-service"]) {
        if (/^    ports:/m.test(serviceBlockFrom(compose, service))) errors.push(`${service} must not publish a host port`);
    }
    return errors;
}

function assertNoLegacyPort(errors, path, port) {
    if (new RegExp(`(?:localhost:|127\\.0\\.0\\.1:|APP_PORT=|EXPOSE |port: | -p )${port}(?:\\D|$)`).test(read(path))) {
        errors.push(`${path}: legacy port ${port} remains in owned configuration`);
    }
}

export function collectConfigurationErrors() {
    const errors = [...validateAllocation(allocation)];
    const admin = app("mosaic-admin");
    const adminPackage = JSON.parse(read("packages/mosaic-admin/package.json"));
    for (const script of ["dev", "start"]) {
        if (!adminPackage.scripts?.[script]?.includes(`-p ${admin.runtimePort}`)) {
            errors.push(`packages/mosaic-admin/package.json: ${script} must use ${admin.runtimePort}`);
        }
    }
    const agent = app("agent-service");
    const partner = app("partner-service");
    const marketing = app("marketing-service");
    const order = app("order-service");
    const zone = app("zone-activity");
    const demo = app("demo-activity");

    assertMatch(errors, "packages/agent-service/src/server.ts", new RegExp(`AGENT_SERVICE_PORT \\|\\| ${agent.runtimePort}`), `must default to ${agent.runtimePort}`);
    assertMatch(errors, "packages/agent-service/Dockerfile", new RegExp(`EXPOSE ${agent.runtimePort}`), `must expose ${agent.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/src/system/service-ops/builtin-services.config.ts", new RegExp(`localhost:${agent.runtimePort}`), `must register agent-service at ${agent.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/src/shared/database/seed-definitions.ts", new RegExp(`key: "agent-service"[\\s\\S]{0,400}localhost:${agent.runtimePort}`), `must seed agent-service at ${agent.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/db/service_ops_tables.sql", new RegExp(`'agent-service'[\\s\\S]{0,200}localhost:${agent.runtimePort}`), `must retain the agent registry fallback at ${agent.runtimePort}`);

    for (const [entry, packageName] of [[partner, "partner-service"], [marketing, "marketing-service"], [order, "order-service"]]) {
        assertMatch(errors, `packages/${packageName}/src/main.ts`, new RegExp(`\\|\\| ${entry.runtimePort}`), `must default to ${entry.runtimePort}`);
        assertMatch(errors, `packages/${packageName}/.env.example`, new RegExp(`APP_PORT=${entry.runtimePort}`), `must declare APP_PORT=${entry.runtimePort}`);
        assertMatch(errors, `packages/${packageName}/Dockerfile`, new RegExp(`EXPOSE ${entry.runtimePort}`), `must expose ${entry.runtimePort}`);
        assertMatch(errors, `packages/${packageName}/admin-app/vite.config.js`, new RegExp(`port:\\s*${entry.localFrontendPort}`), `must use Vite port ${entry.localFrontendPort}`);
        assertMatch(errors, "packages/optimus-api/src/system/service-ops/builtin-subapps.config.ts", new RegExp(`${packageName.replace("-service", "")}-service[^\\n]*[\\s\\S]{0,800}localhost:${entry.runtimePort}`), `must register ${packageName} at ${entry.runtimePort}`);
        assertMatch(errors, "packages/optimus-api/db/service_ops_tables.sql", new RegExp(`'${packageName}'[\\s\\S]{0,200}localhost:${entry.runtimePort}`), `must retain the ${packageName} registry fallback at ${entry.runtimePort}`);
    }

    assertMatch(errors, "packages/zone-activity/package.json", new RegExp(`-p ${zone.runtimePort}`), `must use ${zone.runtimePort}`);
    assertMatch(errors, "packages/zone-activity/Dockerfile", new RegExp(`EXPOSE ${zone.runtimePort}`), `must expose ${zone.runtimePort}`);
    assertMatch(errors, "packages/zone-activity/next.config.ts", new RegExp(`\\|\\| ${zone.runtimePort}`), `must use ${zone.runtimePort}`);
    assertMatch(errors, "examples/demo-activity/serve.mjs", new RegExp(`\\|\\| ${demo.runtimePort}`), `must use ${demo.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/src/shared/database/seed-definitions.ts", new RegExp(`key: "zone-activity"[\\s\\S]{0,400}localhost:${zone.runtimePort}`), `must seed zone-activity at ${zone.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/src/shared/database/seed-definitions.ts", new RegExp(`key: "demo-activity"[\\s\\S]{0,400}localhost:${demo.runtimePort}`), `must seed demo-activity at ${demo.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/db/service_ops_tables.sql", new RegExp(`'zone-activity'[\\s\\S]{0,200}localhost:${zone.runtimePort}`), `must retain the zone registry fallback at ${zone.runtimePort}`);
    assertMatch(errors, "packages/optimus-api/db/service_ops_tables.sql", new RegExp(`'demo-activity'[\\s\\S]{0,200}localhost:${demo.runtimePort}`), `must retain the demo registry fallback at ${demo.runtimePort}`);

    assertMatch(errors, "docker-compose.dev.yml", /8200:8080/, "must publish Adminer as 8200:8080");
    const productionCompose = read("docker-compose.prod.yml");
    if (!/APP_PORT:\s*8100/.test(serviceBlockFrom(productionCompose, "partner-service"))) errors.push("docker-compose.prod.yml: partner-service must explicitly configure APP_PORT=8100");
    if (!/APP_PORT:\s*8104/.test(serviceBlockFrom(productionCompose, "order-service"))) errors.push("docker-compose.prod.yml: order-service must explicitly configure APP_PORT=8104");
    errors.push(...validateProductionCompose(productionCompose).map((error) => `docker-compose.prod.yml: ${error}`));
    assertMatch(errors, "docker-compose.prod.yml", /\$\{ADMIN_PORT:-8080\}:8080/, "must publish only Caddy on 8080");
    assertMatch(errors, "docker-compose.prod.yml", /\$\{NEXT_PUBLIC_PORT:-8086\}:8086/, "must publish only C-end entry on 8086");

    for (const [path, port] of [
        ["packages/agent-service/src/server.ts", 8087],
        ["packages/partner-service/src/main.ts", 8089],
        ["packages/marketing-service/src/main.ts", 8090],
        ["packages/order-service/src/main.ts", 8091],
        ["packages/zone-activity/package.json", 8088],
        ["examples/demo-activity/serve.mjs", 5190],
    ]) assertNoLegacyPort(errors, path, port);

    return errors;
}

function main() {
    const errors = collectConfigurationErrors();
    if (errors.length) {
        console.error("❌ Port allocation check failed:");
        for (const error of errors) console.error(` - ${error}`);
        process.exitCode = 1;
        return;
    }
    console.log("✅ Port allocation is valid and owned runtime configuration matches config/port-allocation.json");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
