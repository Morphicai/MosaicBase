import { test } from "node:test";
import assert from "node:assert/strict";
import { createMosaicClient, StorageService } from "../index";

function createWebStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

function withWindow(local: Storage, session: Storage, run: () => void) {
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: local,
    sessionStorage: session,
  };
  try {
    run();
  } finally {
    if (previous === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = previous;
  }
}

test("sessionStorage and localStorage isolate areas across refresh and new sessions", () => {
  const sharedLocal = createWebStorage();
  const firstSession = createWebStorage();

  sharedLocal.setItem("mosaic:appA:session:legacyKey", JSON.stringify("old-misplaced-value"));

  withWindow(sharedLocal, firstSession, () => {
    const appA = createMosaicClient({ appId: "appA" });
    const appB = createMosaicClient({ appId: "appB" });

    assert.equal(appA.sessionStorage.set("tokenHint", "session-only"), true);
    assert.equal(appA.localStorage.set("theme", "dark"), true);
    assert.equal(appB.sessionStorage.set("tokenHint", "other-session"), true);
    assert.equal(appB.localStorage.set("theme", "light"), true);

    assert.equal(firstSession.getItem("mosaic:appA:session:tokenHint"), JSON.stringify("session-only"));
    assert.equal(sharedLocal.getItem("mosaic:appA:session:tokenHint"), null);
    assert.equal(sharedLocal.getItem("mosaic:appA:local:theme"), JSON.stringify("dark"));

    assert.equal(appA.sessionStorage.get("legacyKey"), null);
    assert.deepEqual(appA.sessionStorage.keys(), ["tokenHint"]);
    assert.equal(appA.sessionStorage.size(), 1);
  });

  // Simulate browser refresh: same sessionStorage and localStorage remain.
  withWindow(sharedLocal, firstSession, () => {
    const appA = createMosaicClient({ appId: "appA" });
    assert.equal(appA.sessionStorage.get("tokenHint"), "session-only");
    assert.equal(appA.localStorage.get("theme"), "dark");
  });

  // Simulate new session: fresh sessionStorage, existing localStorage.
  const secondSession = createWebStorage();
  withWindow(sharedLocal, secondSession, () => {
    const appA = createMosaicClient({ appId: "appA" });
    const appB = createMosaicClient({ appId: "appB" });

    assert.equal(appA.sessionStorage.get("tokenHint"), null);
    assert.equal(appA.sessionStorage.get("legacyKey"), null);
    assert.equal(appA.localStorage.get("theme"), "dark");
    assert.equal(appB.localStorage.get("theme"), "light");

    // Explicit cleanup of legacy mis-stored session keys affects only appA's session prefix in localStorage.
    assert.equal(appA.sessionStorage.clear("local"), true);
    assert.equal(sharedLocal.getItem("mosaic:appA:session:legacyKey"), null);
    assert.equal(appA.localStorage.get("theme"), "dark");
    assert.equal(appB.localStorage.get("theme"), "light");
  });
});

test("preserves falsy values and honors falsy defaults for get and getWithExpiry", () => {
  const local = createWebStorage();
  const session = createWebStorage();

  withWindow(local, session, () => {
    const client = createMosaicClient({ appId: "falsy" });
    const cases: Array<[string, unknown, unknown]> = [
      ["flag", false, true],
      ["count", 0, 42],
      ["text", "", "non-empty"],
      ["empty", null, "fallback"],
    ];

    for (const [key, value, truthyDefault] of cases) {
      assert.equal(client.sessionStorage.set(key, value), true);
      assert.strictEqual(client.sessionStorage.get(key, undefined, truthyDefault), value);
      assert.equal(client.localStorage.setWithExpiry(key, value, 60_000), true);
      assert.strictEqual(client.localStorage.getWithExpiry(key, undefined, truthyDefault), value);
    }

    // Missing, corrupt, and expired values return falsy defaults accurately.
    assert.strictEqual(client.sessionStorage.get("missingBool", undefined, false), false);
    assert.strictEqual(client.sessionStorage.get("missingNum", undefined, 0), 0);
    assert.strictEqual(client.sessionStorage.get("missingStr", undefined, ""), "");

    session.setItem("mosaic:falsy:session:corrupt", "{bad-json");
    assert.strictEqual(client.sessionStorage.get("corrupt", undefined, false), false);
    assert.strictEqual(client.sessionStorage.getWithExpiry("corrupt", undefined, 0), 0);

    local.setItem("mosaic:falsy:local:badEnvelope", JSON.stringify({ value: 123 }));
    assert.strictEqual(client.localStorage.getWithExpiry("badEnvelope", undefined, ""), "");

    assert.equal(client.sessionStorage.setWithExpiry("expired", "stale", -1), true);
    assert.strictEqual(client.sessionStorage.getWithExpiry("expired", undefined, false), false);
    assert.equal(client.sessionStorage.has("expired"), false);
  });
});

test("unserializable values return false without corrupting existing items and encrypt preserves falsy", () => {
  const local = createWebStorage();
  const session = createWebStorage();

  withWindow(local, session, () => {
    const client = createMosaicClient({ appId: "guard" });
    assert.equal(client.sessionStorage.set("existing", "safe"), true);
    assert.equal(client.sessionStorage.set("existing", undefined), false);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    assert.equal(client.sessionStorage.set("existing", circular), false);
    assert.equal(client.sessionStorage.get("existing"), "safe");

    const encrypted = new StorageService({ prefix: "enc:", defaultType: "session", encrypt: true });
    assert.equal(encrypted.set("flag", false), true);
    assert.equal(encrypted.set("count", 0), true);
    assert.equal(encrypted.set("text", ""), true);
    assert.strictEqual(encrypted.get("flag", undefined, true), false);
    assert.strictEqual(encrypted.get("count", undefined, 9), 0);
    assert.strictEqual(encrypted.get("text", undefined, "fallback"), "");
    assert.equal(local.getItem("enc:flag"), null);

    session.setItem("enc:corrupt", "%%%not-base64%%%");
    assert.strictEqual(encrypted.get("corrupt", undefined, false), false);
  });
});

test("clear only removes keys matching the app prefix in the target storage", () => {
  const local = createWebStorage();
  const session = createWebStorage();

  withWindow(local, session, () => {
    const appA = createMosaicClient({ appId: "appA" });
    const appB = createMosaicClient({ appId: "appB" });

    appA.sessionStorage.set("k1", 1);
    appA.sessionStorage.set("k2", 2);
    appA.localStorage.set("k1", 10);
    appB.sessionStorage.set("k1", 20);

    assert.equal(appA.sessionStorage.clear(), true);
    assert.deepEqual(appA.sessionStorage.keys(), []);
    assert.equal(appA.localStorage.get("k1"), 10);
    assert.equal(appB.sessionStorage.get("k1"), 20);
  });
});
