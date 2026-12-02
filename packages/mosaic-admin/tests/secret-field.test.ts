import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filterSecretOptions, secretBindingLabel, SecretField, secretFieldItems, suggestedSecretKey } from "../src/components/secret-field";
import { secretUsageLabel } from "../src/components/secret-keys-table";

const options = [
  { ref: "twilio/PROD_SECRET", groupName: "twilio", keyName: "PROD_SECRET", label: "Twilio 生产", version: 2 },
  { ref: "twilio/STAGING_SECRET", groupName: "twilio", keyName: "STAGING_SECRET", label: null, version: 1 },
  { ref: "smtp/PASSWORD", groupName: "smtp", keyName: "PASSWORD", label: null, version: 1 },
];
const t = (zh: string, en: string) => en;

test("search filters existing secrets by group and key without regard to case", () => {
  assert.deepEqual(filterSecretOptions(options, "").map(o => o.ref), ["twilio/PROD_SECRET", "twilio/STAGING_SECRET", "smtp/PASSWORD"]);
  assert.deepEqual(filterSecretOptions(options, "TWILIO").map(o => o.ref), ["twilio/PROD_SECRET", "twilio/STAGING_SECRET"]);
  assert.deepEqual(filterSecretOptions(options, "staging_secret").map(o => o.ref), ["twilio/STAGING_SECRET"]);
  assert.deepEqual(filterSecretOptions(options, "smtp/password").map(o => o.ref), ["smtp/PASSWORD"]);
  assert.deepEqual(filterSecretOptions(options, "nothing"), []);
});

test("a typed value becomes a create item unless it names an existing key exactly", () => {
  assert.deepEqual(secretFieldItems(options, ""), options.map(option => ({ kind: "existing", option })));
  const created = secretFieldItems(options, "sk_live_new");
  assert.equal(created.at(-1)?.kind, "create");
  assert.deepEqual(created.at(-1), { kind: "create", value: "sk_live_new" });
  // An exact key name is a selection, not a new secret.
  assert.equal(secretFieldItems(options, "PROD_SECRET").some(item => item.kind === "create"), false);
  assert.deepEqual(secretFieldItems(options, "PROD_SECRET").map(item => item.kind === "existing" ? item.option.ref : "create"), ["twilio/PROD_SECRET"]);
  // Whitespace around a typed secret is trimmed before it is stored.
  assert.deepEqual(secretFieldItems([], "  sk_live_padded  ").at(-1), { kind: "create", value: "sk_live_padded" });
});

test("the binding label names group, key, environment and active version", () => {
  assert.equal(secretBindingLabel(null, "default"), null);
  assert.equal(secretBindingLabel(undefined, "default"), null);
  assert.equal(secretBindingLabel({ ref: "twilio/PROD_SECRET", label: "Twilio 生产", version: 2 } as never, "prod"), "Twilio 生产 · twilio/PROD_SECRET · prod · v2");
  assert.equal(secretBindingLabel({ ref: "twilio/PROD_SECRET", label: null, version: null } as never, "prod"), "twilio/PROD_SECRET · prod");
});

test("renders a combobox trigger with the current binding and a clear action, and a placeholder when unbound", () => {
  const bound = { ownerType: "message-connection", ownerId: "c1", field: "apiKeySecret", env: "default", ref: "twilio/PROD_SECRET", groupName: "twilio", keyName: "PROD_SECRET", label: "Twilio 生产", version: 2, owner: null };
  const html = renderToStaticMarkup(createElement(SecretField, { ownerType: "message-connection", ownerId: "c1", field: "apiKeySecret", env: "default", label: "API secret", binding: bound, t }));
  assert.match(html, /role="combobox"/);
  assert.match(html, /Twilio 生产 · twilio\/PROD_SECRET · default · v2/);
  assert.match(html, /aria-label="Clear binding"/);
  assert.doesNotMatch(html, /<select|<input[^>]*type="password"/);

  const unbound = renderToStaticMarkup(createElement(SecretField, { ownerType: "message-connection", ownerId: "c1", field: "apiKeySecret", env: "default", label: "API secret", required: true, t }));
  assert.match(unbound, /Choose or enter a secret/);
  assert.doesNotMatch(unbound, /aria-label="Clear binding"/);
  assert.match(unbound, /\*/);

  const disabled = renderToStaticMarkup(createElement(SecretField, { ownerType: "message-connection", ownerId: "c1", field: "apiKeySecret", env: "default", label: "API secret", disabled: true, t }));
  assert.match(disabled, /disabled=""/);
});

test("usage labels prefer the resource name and never print its internal id", () => {
  assert.equal(secretUsageLabel({ ownerType: "message-connection", ownerId: "11111111-1111-4111-8111-111111111111", ownerName: "Resend 生产", field: "apiKey", env: "prod" }), "message-connection:Resend 生产 / apiKey (prod)");
  assert.equal(secretUsageLabel({ ownerType: "message-connection", ownerId: "11111111-1111-4111-8111-111111111111", ownerName: null, field: "apiKey", env: "prod" }), "message-connection / apiKey (prod)");
  assert.doesNotMatch(secretUsageLabel({ ownerType: "message-connection", ownerId: "11111111-1111-4111-8111-111111111111", ownerName: "Resend 生产", field: "apiKey", env: "prod" }), /11111111-1111/);
});

test("suggested key names are readable and never contain a resource id", () => {
  assert.equal(suggestedSecretKey("apiKey"), "API_KEY");
  assert.equal(suggestedSecretKey("accessKeySecret"), "ACCESS_KEY_SECRET");
  assert.equal(suggestedSecretKey("signingSecret"), "SIGNING_SECRET");
  assert.equal(suggestedSecretKey("api-key"), "API_KEY");
  assert.doesNotMatch(suggestedSecretKey("apiKey"), /[0-9a-f]{8}-[0-9a-f]{4}/);
});
