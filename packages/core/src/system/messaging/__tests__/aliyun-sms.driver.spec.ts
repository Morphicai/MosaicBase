import { createHash, createHmac } from "node:crypto";
import { AliyunSmsDriver } from "../providers/aliyun-sms.driver";

const connection = { settings: {}, credentials: { accessKeyId: "FixtureAccessKey", accessKeySecret: "fixture-secret-123" } };
const signal = new AbortController().signal;
const messageId = "123e4567-e89b-12d3-a456-426614174000";
const payload = { channel: "sms", to: "+8613800138000", templateId: "SMS_1002", signature: "测试签名", variables: { code: "104927" } } as const;
const json = (value: unknown) => new Response(JSON.stringify(value));

it("signs a form request, normalizes the destination and requires a real BizId", async () => {
    const request = jest.fn().mockResolvedValueOnce(json({ Code: "OK", BizId: "1234^0" }))
        .mockResolvedValueOnce(json({ Code: "OK" }))
        .mockResolvedValueOnce(json({ Code: "isv.MOBILE_NUMBER_ILLEGAL", Message: "private recipient" }))
        .mockResolvedValueOnce(json({ Code: "isv.SYSTEM_ERROR" }));
    const driver = new AliyunSmsDriver(request);
    await expect(driver.send(connection, payload, { messageId, signal })).resolves.toEqual({ state: "accepted", providerMessageId: "1234^0" });
    const [url, options] = request.mock.calls[0];
    expect(url).toBe("https://dysmsapi.aliyuncs.com/");
    expect(Object.fromEntries(new URLSearchParams(options.body))).toEqual({
        PhoneNumbers: "13800138000", SignName: payload.signature, TemplateCode: payload.templateId,
        TemplateParam: JSON.stringify(payload.variables), OutId: messageId,
    });
    const names = Object.keys(options.headers).filter(name => name !== "Authorization").sort();
    const hash = (input: string) => createHash("sha256").update(input).digest("hex");
    expect(options.headers["x-acs-content-sha256"]).toBe(hash(options.body));
    const canonical = ["POST", "/", "", ...names.map(name => `${name}:${options.headers[name]}`),
        "", names.join(";"), hash(options.body)].join("\n");
    const expected = createHmac("sha256", connection.credentials.accessKeySecret).update("ACS3-HMAC-SHA256\n" + hash(canonical)).digest("hex");
    expect(options.headers.Authorization).toContain(`Signature=${expected}`);
    await expect(driver.send(connection, payload, { messageId, signal })).resolves.toMatchObject({ state: "unknown" });
    await expect(driver.send(connection, payload, { messageId, signal })).resolves.toEqual({ state: "rejected", code: "aliyun_mobile_number_illegal" });
    await expect(driver.send(connection, payload, { messageId, signal })).resolves.toMatchObject({ state: "unknown" });
    await expect(driver.send(connection, { ...payload, to: "13800138000" }, { messageId, signal })).resolves.toMatchObject({ state: "rejected" });
    expect(request).toHaveBeenCalledTimes(4);
});

it("matches only the original message and returns a sanitized lookup result", async () => {
    const data = { OutId: messageId, PhoneNum: "8613800138000", SendStatus: 2, ReceiveDate: "2026-03-11 08:12:01",
        Content: "private fixture OTP 104927", ErrCode: "private fixture error" };
    const request = jest.fn().mockResolvedValueOnce(json({ Code: "OK", SmsSendDetailDTOs: { SmsSendDetailDTO: [data] } }))
        .mockResolvedValueOnce(json({ Code: "OK", SmsSendDetailDTOs: { SmsSendDetailDTO: [{ ...data, OutId: "other" }] } }));
    const driver = new AliyunSmsDriver(request);
    const query = { messageId, providerMessageId: "1234^0", destination: payload.to, submittedAt: new Date("2026-03-10T23:59:30Z") };
    const result = await driver.queryReceipt(connection, query, signal);
    expect(result).toMatchObject({ state: "failed", code: "aliyun_delivery_failed", occurredAt: new Date("2026-03-11T00:12:01Z") });
    expect(JSON.stringify(result)).not.toMatch(/private|104927|13800138000/);
    expect(Object.fromEntries(new URLSearchParams(request.mock.calls[0][1].body))).toMatchObject({
        PhoneNumber: "13800138000", BizId: "1234^0", SendDate: "20260311",
    });
    await expect(driver.queryReceipt(connection, query, signal)).resolves.toBeNull();
});
