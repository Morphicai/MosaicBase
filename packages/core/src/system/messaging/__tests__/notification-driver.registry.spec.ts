import { NotificationDriver } from "../notification-driver";
import { InvalidNotificationConfiguration, NotificationDriverRegistry } from "../notification-driver.registry";

const regional: NotificationDriver = {
    descriptor: {
        key: "test-regional",
        label: "Test SMS",
        channel: "sms",
        templateMode: "approved",
        fields: [
            { key: "region", label: "Region", type: "select", choices: ["test"], required: true },
            { key: "token", label: "Credential", type: "secret", required: true },
        ],
    },
    send: async ({ settings, credentials }, payload, { messageId }) => {
        if (settings.region !== "test" || !credentials.token || !("templateId" in payload)) {
            return { state: "rejected", code: "test_invalid" };
        }
        return { state: "accepted", providerMessageId: `regional:${messageId}` };
    },
};

describe("notification driver integration contract", () => {
    it("supports a deployment-owned driver with public fields and private credentials", async () => {
        const registry = new NotificationDriverRegistry([regional]);
        const config = registry.configure("test-regional", { region: "test" }, { token: "fixture-credential" });
        expect(registry.list()).toEqual([expect.objectContaining({
            channel: "sms", templateMode: "approved", signedReceipt: false,
        })]);
        expect(JSON.stringify(registry.list())).not.toContain("fixture-credential");
        await expect(registry.get("test-regional").send(config, {
            channel: "sms", to: "+15555550100", templateId: "demo", signature: "Demo", variables: { code: "0123" },
        }, { messageId: "message-one", signal: new AbortController().signal })).resolves.toEqual({
            state: "accepted", providerMessageId: "regional:message-one",
        });
    });

    it("rejects a duplicate driver and settings that mix credential or undeclared fields", () => {
        const registry = new NotificationDriverRegistry([regional]);
        expect(() => new NotificationDriverRegistry([regional, { ...regional }])).toThrow(/duplicate/);
        expect(() => registry.configure("test-regional", { region: "other" }, { token: "fixture" })).toThrow(InvalidNotificationConfiguration);
        expect(() => registry.configure("test-regional", { region: "test", token: "fixture" }, {})).toThrow(InvalidNotificationConfiguration);
        expect(() => registry.configure("test-regional", { region: "test" }, { ref: "other/KEY" })).toThrow(InvalidNotificationConfiguration);
        expect(() => registry.configure("test-regional", { region: "test" }, {})).toThrow(InvalidNotificationConfiguration);
    });
});
