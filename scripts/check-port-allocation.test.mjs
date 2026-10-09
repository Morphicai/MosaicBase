import assert from "node:assert/strict";
import test from "node:test";
import { validateAllocation, validateProductionCompose } from "./check-port-allocation.mjs";

const valid = {
    policy: { productionPublicPorts: [8080] },
    applications: [
        { key: "gateway", class: "platform", runtimePort: 8080, reservedPort: 8081, productionPublished: true },
        { key: "domain", class: "l2", runtimePort: 8100, reservedPort: 8101, localFrontendPort: 8101, productionPublished: false },
        { key: "demo", class: "demo", runtimePort: 8180, reservedPort: 8181, productionPublished: false },
    ],
    developmentTools: [{ key: "adminer", hostPort: 8200, containerPort: 8080 }],
};

test("accepts a non-overlapping paired allocation", () => {
    assert.deepEqual(validateAllocation(valid), []);
});

test("accepts the new admin platform slot and rejects extending it into L2", () => {
    const value = structuredClone(valid);
    value.applications.push({ key: "mosaic-admin", class: "platform", runtimePort: 8090, reservedPort: 8091, productionPublished: false });
    assert.deepEqual(validateAllocation(value), []);
    value.applications[3].runtimePort = 8100;
    value.applications[3].reservedPort = 8101;
    assert.match(validateAllocation(value).join("\n"), /outside platform range/);
});

test("rejects duplicate ports and a non-paired frontend", () => {
    const broken = structuredClone(valid);
    broken.applications[1].runtimePort = 8080;
    broken.applications[1].reservedPort = 8102;
    broken.applications[1].localFrontendPort = 8103;
    const errors = validateAllocation(broken).join("\n");
    assert.match(errors, /reservedPort must immediately follow runtimePort/);
    assert.match(errors, /already claimed/);
    assert.match(errors, /localFrontendPort must use the reserved port/);
});

test("rejects an L2 service outside the L2 range and an unexpected public port", () => {
    const broken = structuredClone(valid);
    broken.applications[1].runtimePort = 8082;
    broken.applications[1].reservedPort = 8083;
    broken.applications[2].productionPublished = true;
    const errors = validateAllocation(broken).join("\n");
    assert.match(errors, /outside l2 range/);
    assert.match(errors, /productionPublicPorts must exactly match/);
});

const composeFixture = `services:
  optimus-core:
    ports:
      - "\${NEXT_PUBLIC_PORT:-8086}:8086"
  partner-service:
    environment:
      APP_PORT: 8100
  order-service:
    environment:
      APP_PORT: 8104
  caddy:
    ports:
      - "\${ADMIN_PORT:-8080}:8080"
`;

test("accepts Gateway-only production exposure and rejects an L2 host mapping", () => {
    assert.deepEqual(validateProductionCompose(composeFixture), []);
    const broken = composeFixture.replace("  order-service:\n    environment:", "  order-service:\n    ports:\n      - \"8104:8104\"\n    environment:");
    assert.match(validateProductionCompose(broken).join("\n"), /order-service must not publish a host port/);
});
