import { test } from "node:test";
import assert from "node:assert/strict";
import {
    DEFAULT_LOCAL_PASSWORD_POLICY,
    LOCAL_PASSWORD_SECURITY_BASELINE,
    parseLocalPasswordPolicy,
    toNativeCredentialRequestDescriptor,
    validateLocalPasswordPolicy,
} from "../index";

test("local password policy accepts only safe, bounded public configuration", () => {
    const policy = parseLocalPasswordPolicy({
        version: 1,
        loginIdentifiers: ["email", "username"],
        registrationEnabled: true,
        password: { minimumLength: 12, maximumLength: 128 },
        recoveryEnabled: false,
        requireVerifiedIdentifier: false,
    });
    const descriptor = toNativeCredentialRequestDescriptor("username-password", policy);
    assert.deepEqual(descriptor.identifierKinds, ["email", "username"]);
    assert.equal(descriptor.password.minimumLength, 12);
    assert.equal(JSON.stringify(descriptor).match(/secret|hash|rateLimit|passwordValue/i), null);
});

test("local password policy rejects attempts to lower or bypass the platform baseline", () => {
    const unsafe = validateLocalPasswordPolicy({
        ...DEFAULT_LOCAL_PASSWORD_POLICY,
        password: { minimumLength: LOCAL_PASSWORD_SECURITY_BASELINE.minimumPasswordLength - 1, maximumLength: 128 },
        rateLimitDisabled: true,
    });
    assert.equal(unsafe.valid, false);
    assert.ok(unsafe.errors.some((error) => error.field === "password.minimumLength"));
    assert.ok(unsafe.errors.some((error) => error.field === "rateLimitDisabled"));
});
