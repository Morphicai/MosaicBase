import { Logger } from "@nestjs/common";
import * as Sentry from "@sentry/nestjs";
import { SentryTypeOrmLogger } from "../../../shared/database/sentry-typeorm-logger";

jest.mock("@sentry/nestjs", () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));

it("keeps authentication payloads out of database debug, errors, slow-query reports and Sentry", () => {
    const previous = process.env.NODE_ENV; process.env.NODE_ENV = "development";
    const spies = ["debug", "error", "warn", "log"].map(method => jest.spyOn(Logger.prototype, method as any).mockImplementation(() => undefined));
    try {
        const secret = "synthetic-auth-state-must-not-be-logged";
        const logger = new SentryTypeOrmLogger(), query = 'INSERT INTO "op_auth_state" (id, payload) VALUES (?, ?)';
        logger.logQuery(query, ["id", secret]);
        logger.logQueryError(Object.assign(new Error(secret), { parameters: [secret] }), query, [secret]);
        logger.logQuerySlow(900, query, [secret]);
        logger.log("warn", query + secret);
        const calls = [...spies.flatMap(spy => spy.mock.calls), ...(Sentry.captureException as jest.Mock).mock.calls, ...(Sentry.captureMessage as jest.Mock).mock.calls];
        const serialized = JSON.stringify(calls, (_key, value) => value instanceof Error ? { message: value.message, ...value } : value);
        expect(serialized).not.toContain(secret);
        expect(serialized).not.toContain(query);
    } finally {
        spies.forEach(spy => spy.mockRestore()); jest.clearAllMocks();
        if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    }
});
