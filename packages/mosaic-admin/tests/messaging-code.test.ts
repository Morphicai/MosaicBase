import assert from "node:assert/strict";
import test from "node:test";
import { formatMessagingCode, parseMessagingCode, type DirectMessage } from "../src/lib/messaging-code";
import { allowsMessagingSection, MESSAGING_SECTIONS } from "../src/lib/messaging-navigation";

const email = { channel: "email", input: {
  to: "reader@example.test", subject: "Report ready", text: "Hello {{reader}}.\n\"Your report\" is ready);", idempotencyKey: "report-1",
} } satisfies DirectMessage;
const sms = { channel: "sms", input: {
  to: "+12025550120", text: "Report ready", idempotencyKey: "report-1",
} } satisfies DirectMessage;

test("editable SDK calls round-trip email and SMS without changing message text", () => {
  for (const message of [email, sms]) {
    const code = formatMessagingCode(message);
    assert.deepEqual(parseMessagingCode(code, message.channel), message);
    assert.deepEqual(parseMessagingCode(code.replace(/^await /, "").replace(/;$/, ""), message.channel), message);
  }
});

test("code mode accepts one allowlisted SDK method with its own fields", () => {
  const code = formatMessagingCode(email);
  for (const invalid of [
    code + "\n" + code,
    "const result = " + code,
    code.replace("mosaic.sendEmail", "mosaic.getMessage"),
    code.replace('"Report ready"', 'makeSubject()'),
    code.replace('"subject"', '"connectionId"'),
    code.replace('"report-1"', '""'),
  ]) assert.equal(parseMessagingCode(invalid, "email"), undefined);
  assert.equal(parseMessagingCode(code, "sms"), undefined);
});

test("send page permits connection managers or testers with messaging read access", () => {
  const send = MESSAGING_SECTIONS.find(section => section.key === "send")!;
  const canOpen = (...actions: string[]) => allowsMessagingSection(actions.map(action => `platform:messaging:${action}`), send);
  assert.equal(canOpen("read", "connection"), true);
  assert.equal(canOpen("read", "test"), true);
  assert.equal(canOpen("read", "records"), false);
  assert.equal(canOpen("test"), false);
});
