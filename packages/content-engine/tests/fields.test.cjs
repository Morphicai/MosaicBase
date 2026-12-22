const assert = require("node:assert/strict");
const { test } = require("node:test");
const { publicFields, readField, fieldChange, addedRequiredField, matchesScalar } = require("../dist");

const field = { key: "legacy_key", type: "text", public: true, localized: true, required: false };

test("language selection respects legacy keys, falsy values and explicit references", () => {
  const ref = { source: "metadata" };
  const values = {
    shared: { legacy_key: false },
    localized: { en: { legacy_key: "fallback" }, fr: { legacy_key: ref }, de: { legacy_key: "" } },
  };
  assert.deepEqual(readField(field, values, "de", "en"), { value: "", language: "de" });
  assert.equal(readField(field, values, "fr", "en").value, ref);
  assert.deepEqual(readField(field, values, "es", "en"), { value: "fallback", language: "en" });
  assert.deepEqual(readField({ ...field, localized: false }, values), { value: false });
  assert.equal(readField(field, values, "es"), null);
});

test("only explicit public fields and own values are projected", () => {
  assert.deepEqual(publicFields([field, { public: false }, {}]), [field]);
  const values = { shared: Object.create({ legacy_key: 1 }), localized: {} };
  assert.equal(readField({ ...field, localized: false }, values), null);
});

test("structural changes are distinct from presentation changes", () => {
  assert.equal(fieldChange(field, { ...field, label: "New" }), null);
  assert.equal(fieldChange(field), "removed");
  assert.equal(fieldChange(field, { ...field, localized: false }), "localized");
  assert.equal(fieldChange(field, { ...field, type: "number" }), "type");
  assert.equal(fieldChange(field, { ...field, required: true }), "required");
  const extra = { ...field, key: "extra", required: true };
  assert.equal(addedRequiredField([field], [field, extra]), extra);
  assert.equal(addedRequiredField([], [field]), undefined);
});

test("scalar rules reject unsupported kinds, implicit coercion and non-finite values", () => {
  assert.equal(matchesScalar("123", "number"), false);
  assert.equal(matchesScalar(Infinity, "number"), false);
  assert.equal(matchesScalar(0, "number"), true);
  assert.equal(matchesScalar(false, "boolean"), true);
  assert.equal(matchesScalar("123", "text", 2), false);
  assert.equal(matchesScalar("123", "unknown"), false);
});

test("rejects exposing private values while permitting an immediate restriction", () => {
  const privateField = { ...field, public: false };
  assert.equal(fieldChange(privateField, field), "exposed");
  assert.equal(fieldChange(field, privateField), null);
});

test("native fields keep their language, labels, limits and media kind", () => {
  const { toContentField, allowsEnumFilter } = require("../dist");
  const key = "legacy_" + "x".repeat(53);
  const label = { en: "Description", zh: "说明" };
  const text = toContentField({ ...field, key, label, type: "textarea", maxLength: 5000 });
  assert.deepEqual(text, { key, kind: "longText", label, localized: true, required: false, public: true, maxLength: 5000 });
  for (const type of ["image", "video", "audio", "file"]) {
    const media = toContentField({ ...field, type });
    assert.equal(media.kind, "media");
    assert.equal(media.mediaKind, type);
    assert.equal(media.multiple, false);
    assert.equal(allowsEnumFilter(media), false);
  }
  assert.throws(() => toContentField({ ...field, type: "unknown" }), TypeError);
  assert.throws(() => toContentField({ ...field, type: "select" }), TypeError);
});

test("only a public shared single enum can opt into exact filtering", () => {
  const { toContentField, allowsEnumFilter } = require("../dist");
  const options = [{ key: "monthly", label: { en: "Monthly", zh: "月付" } }];
  const mapped = toContentField({ ...field, localized: false, type: "select", filterable: true, options });
  assert.deepEqual(mapped.enumValues, ["monthly"]);
  assert.deepEqual(mapped.enumLabels, { monthly: options[0].label });
  assert.equal(allowsEnumFilter(mapped), true);
  for (const change of [{ localized: true }, { public: false }, { multiple: true }, { kind: "number" }]) {
    assert.equal(allowsEnumFilter({ ...mapped, ...change }), false);
  }
});
