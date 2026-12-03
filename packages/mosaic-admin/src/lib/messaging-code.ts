import type { SendEmailInput, SendSmsInput } from "@mosaic-base/server-sdk/messaging";

export type DirectMessage = { channel: "email"; input: SendEmailInput } | { channel: "sms"; input: SendSmsInput };

export function formatMessagingCode({ channel, input }: DirectMessage) {
  const method = channel === "email" ? "sendEmail" : "sendSms";
  return `await mosaic.${method}(${JSON.stringify(input, null, 2)});`;
}

export function parseMessagingCode(code: string, channel: DirectMessage["channel"]): DirectMessage | undefined {
  // Decode one SDK call. The editor text is never loaded as executable JavaScript.
  if (code.length > 225_000) return;
  const call = /^\s*(?:await\s+)?mosaic\.(sendEmail|sendSms)\s*\(\s*(\{[\s\S]*\})\s*\)\s*;?\s*$/.exec(code);
  if (!call || call[1] !== (channel === "email" ? "sendEmail" : "sendSms")) return;
  let input: unknown;
  try { input = JSON.parse(call[2]); } catch { return; }
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const values = input as Record<string, unknown>;
  const keys = Object.keys(values);
  const stringFields = (names: string[]) => names.every(key => Object.hasOwn(values, key) &&
    typeof values[key] === "string" && (values[key] as string).trim());
  if (channel === "email") {
    const fields = ["to", "subject", "text", "idempotencyKey"];
    if (keys.length !== fields.length || !stringFields(fields)) return;
    return { channel, input: values as SendEmailInput };
  }
  const text = ["to", "text", "idempotencyKey"];
  const template = ["to", "templateId", "signature", "variables", "idempotencyKey"];
  if (keys.length === text.length && stringFields(text)) return { channel, input: values as SendSmsInput };
  if (keys.length === template.length && stringFields(["to", "templateId", "signature", "idempotencyKey"]) &&
    values.variables && typeof values.variables === "object" && !Array.isArray(values.variables) &&
    Object.values(values.variables as Record<string, unknown>).every(value => typeof value === "string" && value.trim())) {
    return { channel, input: values as SendSmsInput };
  }
  return;
}
