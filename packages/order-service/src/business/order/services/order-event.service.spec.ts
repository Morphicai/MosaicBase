import { IOrderEventSink, OrderEventRecord } from "../interfaces/order-event-sink.interface";
import { OrderEventService } from "./order-event.service";

const event: OrderEventRecord = {
    orderNo: "order-1",
    eventType: "payment_verified",
    statusBefore: "pending",
    statusAfter: "paid",
    success: true,
    payload: { uid: "user-1", amount: 1, token: "must-not-be-stored" },
};

const sink = (code: string, write: IOrderEventSink["write"]): IOrderEventSink => ({
    getSinkCode: () => code,
    write,
});

describe("OrderEventService", () => {
    it("writes to the database sink and optional sinks without exposing sensitive payload keys", async () => {
        const databaseWrite = jest.fn().mockResolvedValue(undefined);
        const optionalWrite = jest.fn().mockResolvedValue(undefined);
        const service = new OrderEventService(
            sink("database", databaseWrite) as any,
            [sink("webhook", optionalWrite)],
        );

        await service.record(event);

        expect(databaseWrite).toHaveBeenCalledWith(
            expect.objectContaining({ payload: { uid: "user-1", amount: 1 } }),
            expect.any(Object),
        );
        expect(optionalWrite).toHaveBeenCalledWith(expect.objectContaining({ payload: { uid: "user-1", amount: 1 } }));
    });

    it("isolates optional sink failures", async () => {
        const databaseWrite = jest.fn().mockResolvedValue(undefined);
        const optionalWrite = jest.fn().mockRejectedValue(new Error("webhook offline"));
        const service = new OrderEventService(
            sink("database", databaseWrite) as any,
            [sink("webhook", optionalWrite)],
        );

        await expect(service.record(event)).resolves.toBeUndefined();
        expect(databaseWrite).toHaveBeenCalledTimes(1);
    });

    it("propagates database sink failures so the caller can roll back its transaction", async () => {
        const databaseWrite = jest.fn().mockRejectedValue(new Error("database offline"));
        const optionalWrite = jest.fn().mockResolvedValue(undefined);
        const service = new OrderEventService(
            sink("database", databaseWrite) as any,
            [sink("webhook", optionalWrite)],
        );

        await expect(service.record(event)).rejects.toThrow("database offline");
        expect(optionalWrite).not.toHaveBeenCalled();
    });

    it("passes the transaction manager to the database sink", async () => {
        const databaseWrite = jest.fn().mockResolvedValue(undefined);
        const manager = { transactionId: "test-transaction" } as any;
        const service = new OrderEventService(sink("database", databaseWrite) as any, []);

        await service.record(event, manager);

        expect(databaseWrite).toHaveBeenCalledWith(expect.any(Object), { manager });
    });
});
