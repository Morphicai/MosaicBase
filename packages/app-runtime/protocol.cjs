const Ajv = require("ajv");
const { createHash } = require("node:crypto");
const appSchema = require("./schemas/application-v2.schema.json");
const mfSchema = require("./schemas/mf-release-v1.schema.json");

const MANIFEST_PATH = "/.well-known/mosaic-manifest";
const MF_PATH = "/.well-known/mosaic-mf/";
const TARGETS = Object.freeze(["browser", "node"]);
const ajv = new Ajv({ ownProperties: true, strictRequired: false });
const validateApp = ajv.compile(appSchema);
const validateMF = ajv.compile(mfSchema);

const sha256 = value => createHash("sha256").update(value).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function checkSchema(validate, value, label) {
  if (validate(value)) return;
  const error = validate.errors[0];
  throw new TypeError(`${label}: ${error.instancePath || "/"} ${error.message}`);
}

function assertUnique(items, field, error) {
  if (new Set(items.map(item => item[field])).size !== items.length) throw new TypeError(error);
}

function parseApplicationDeclaration(value) {
  checkSchema(validateApp, value, "APP_DECLARATION_INVALID");
  assertUnique(value.entries, "id", "APP_DUPLICATE_ENTRY_ID");
  assertUnique(value.requests ?? [], "code", "APP_DUPLICATE_GRANT_REQUEST");
  assertUnique((value.sdkRequirements ?? []).map(item => ({ key: item.id + ":" + item.target })),
    "key", "APP_DUPLICATE_SDK_REQUIREMENT");
  return value;
}

function applicationFingerprints(app) {
  const { mfReleases = [], description, sdkRequirements, ...rest } = parseApplicationDeclaration(app);
  const integration = {
    ...rest,
    entries: [...rest.entries].sort(by("id")),
    permissions: Object.fromEntries(Object.entries(rest.permissions ?? {}).map(([resource, entry]) =>
      [resource, Array.isArray(entry) ? [...entry].sort() : entry])),
    requests: [...(rest.requests ?? [])].sort(by("code")),
  };
  return { integration: sha256(canonical(integration)), discovery: sha256(canonical({
    ...integration, ...(description === undefined ? {} : { description }), mfReleases: [...mfReleases].sort(),
    ...(sdkRequirements?.length && { sdkRequirements: [...sdkRequirements].sort((a, b) => by("id")(a, b) || by("target")(a, b)) }),
  })) };
}

function by(key) {
  return (a, b) => a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0;
}

function parseMfRelease(value, reference) {
  checkSchema(validateMF, value, "MF_RELEASE_INVALID");
  assertUnique(value.capabilities, "id", "MF_DUPLICATE_CAPABILITY_ID");
  const [, publisher, name] = value.producer.split(".");
  if (reference !== undefined && reference !== `${MF_PATH}${name}/${value.version}/mf-release.json`)
    throw new TypeError("MF_RELEASE_REFERENCE_MISMATCH");
  for (const { id, exposes } of value.capabilities) {
    if (!id.startsWith(`app.${publisher}.`)) throw new TypeError("MF_CAPABILITY_NAMESPACE_MISMATCH");
    for (const target of Object.keys(exposes)) {
      if (!Object.hasOwn(value.targets, target)) throw new TypeError("MF_MISSING_TARGET");
    }
  }
  for (const target of TARGETS) {
    const index = value.targets[target];
    if (!index) continue;
    if (!value.capabilities.some(cap => Object.hasOwn(cap.exposes, target))) throw new TypeError("MF_UNUSED_TARGET");
    if (!Object.keys(index.files).some(file => file.endsWith(".js"))) throw new TypeError("MF_MISSING_JAVASCRIPT");
    if (sha256(canonical(index.files)) !== index.digest) throw new TypeError("MF_FILE_INDEX_DIGEST_MISMATCH");
  }
  return value;
}

function verifyReleaseFiles(index, files) {
  if (files.size !== Object.keys(index.files).length) throw new TypeError("MF_RELEASE_FILE_SET_MISMATCH");
  for (const [name, digest] of Object.entries(index.files)) {
    if (!files.has(name)) throw new TypeError("MF_RELEASE_FILE_MISSING");
    if (sha256(files.get(name)) !== digest) throw new TypeError("MF_RELEASE_FILE_DIGEST_MISMATCH");
  }
}

module.exports = { MANIFEST_PATH, MF_PATH, TARGETS, applicationFingerprints, parseApplicationDeclaration, parseMfRelease, verifyReleaseFiles };
