import { TwilioSmsDriver } from "../providers/twilio-sms.driver";

const connection = {
    settings: { accountSid: "AC" + "1".repeat(32), sender: "MG" + "2".repeat(32) },
    credentials: { apiKeySid: "SK" + "3".repeat(32), apiKeySecret: "fixture-secret-for-testing" },
};
const sid = "SM" + "4".repeat(32);
const attempt = { messageId: "fixture", signal: new AbortController().signal };
const payload = { channel: "sms", to: "+12025550123", text: "Ready. Literal braces: {{name}}." } as const;
const jsonResponse = (value: object, status = 200) => new Response(JSON.stringify(value), { status });

it("submits SMS body and sender directly and requires a Twilio message SID", async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonResponse({ sid }, 201))
        .mockResolvedValueOnce(jsonResponse({}, 201))
        .mockResolvedValueOnce(jsonResponse({ message: "private fixture body" }, 403))
        .mockResolvedValueOnce(jsonResponse({}, 503));
    const driver = new TwilioSmsDriver(request);
    driver.validate(connection);
    await expect(driver.send(connection, payload, attempt)).resolves.toEqual({ state: "accepted", providerMessageId: sid });
    const [url, options] = request.mock.calls[0];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${connection.settings.accountSid}/Messages.json`);
    expect(options).toMatchObject({ method: "POST", redirect: "error", signal: attempt.signal });
    expect(Object.fromEntries(options.body)).toEqual({ To: payload.to, Body: payload.text, MessagingServiceSid: connection.settings.sender });
    expect(options.headers.Authorization).toBe("Basic " + Buffer.from(`${connection.credentials.apiKeySid}:${connection.credentials.apiKeySecret}`).toString("base64"));
    await expect(driver.send(connection, payload, attempt)).resolves.toMatchObject({ state: "unknown" });
    await expect(driver.send(connection, payload, attempt)).resolves.toEqual({ state: "rejected", code: "twilio_http_403" });
    await expect(driver.send(connection, payload, attempt)).resolves.toEqual({ state: "unknown", code: "twilio_http_503" });
    await expect(driver.send(connection, { ...payload, to: "2025550123" }, attempt)).resolves.toMatchObject({ state: "rejected" });
    expect(request).toHaveBeenCalledTimes(4);
});

it("only reconciles a matching message SID and destination with a final provider state", async () => {
    const date = new Date(Date.now() - 20_000);
    const data = { sid, to: payload.to, status: "delivered", date_updated: date.toUTCString(), body: "private message" };
    const request = jest.fn().mockResolvedValueOnce(jsonResponse(data))
        .mockResolvedValueOnce(jsonResponse({ ...data, status: "undelivered", error_code: 30005 }))
        .mockResolvedValueOnce(jsonResponse({ ...data, to: "+12025550124" }))
        .mockResolvedValueOnce(jsonResponse({ ...data, status: "sent" }));
    const driver = new TwilioSmsDriver(request);
    const query = { providerMessageId: sid, destination: payload.to };
    await expect(driver.queryReceipt(connection, query, attempt.signal)).resolves.toMatchObject({ providerMessageId: sid, state: "delivered" });
    const failed = await driver.queryReceipt(connection, query, attempt.signal);
    expect(failed).toMatchObject({ providerMessageId: sid, state: "failed", code: "twilio_30005" });
    expect(JSON.stringify(failed)).not.toContain("private message");
    await expect(driver.queryReceipt(connection, query, attempt.signal)).resolves.toBeNull();
    await expect(driver.queryReceipt(connection, query, attempt.signal)).resolves.toBeNull();
});

it("verifies the credential pair against the Messages endpoint, not the trial-restricted Accounts endpoint", async () => {
    // Trial accounts cannot read /Accounts/{Sid}.json (70004), so check lists Messages instead.
    const ok = new TwilioSmsDriver(jest.fn().mockResolvedValueOnce(jsonResponse({ messages: [] }, 200)));
    await expect(ok.check(connection, attempt.signal)).resolves.toBeUndefined();
    const [url, options] = (ok as unknown as { request: jest.Mock }).request.mock.calls[0];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${connection.settings.accountSid}/Messages.json?PageSize=1`);
    expect(options).toMatchObject({ method: "GET", redirect: "error", signal: attempt.signal });
    expect(options.headers.Authorization).toBe("Basic " + Buffer.from(`${connection.credentials.apiKeySid}:${connection.credentials.apiKeySecret}`).toString("base64"));

    // A rejected credential pair fails the check instead of passing as configuration-only valid.
    // The supplier body never surfaces: only the HTTP status is reported.
    const rejected = new TwilioSmsDriver(jest.fn().mockResolvedValueOnce(jsonResponse({ code: 20003, message: "private supplier detail" }, 401)));
    await expect(rejected.check(connection, attempt.signal)).rejects.toThrow(/^twilio_check_http_401$/);
});
