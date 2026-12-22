import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { FulfillmentHandoff, Page, PaymentMode, RefundChange } from "@mosaic-base/commerce-contract";
import { EntityManager, MoreThan } from "typeorm";
import { CommerceDatabase } from "./commerce.database";
import { CommerceBillingPeriod, CommerceDeliverySequence, CommerceFulfillment, CommerceRefund } from "./commerce.entity";

type Stream = "fulfillments" | "refund-changes";
type Environment = "sandbox" | "live";
const pageSize = 50;

function scopeKey(stream: Stream, appKey: string, serviceKey: string, environment: Environment) {
    return createHash("sha256").update(JSON.stringify([stream, appKey, serviceKey, environment])).digest("hex");
}

export async function allocateDeliveryPosition(manager: EntityManager, stream: Stream, appKey: string,
    serviceKey: string, mode: PaymentMode) {
    const deliveryScope = scopeKey(stream, appKey, serviceKey, mode === "live" ? "live" : "sandbox");
    // The write lock on the counter is held until the record is committed.
    await manager.createQueryBuilder().insert().into(CommerceDeliverySequence)
        .values({ scopeKey: deliveryScope, position: 0 }).orUpdate(["scope_key"], ["scope_key"]).execute();
    const key = { scopeKey: deliveryScope };
    await manager.increment(CommerceDeliverySequence, key, "position", 1);
    const sequence = await manager.findOneOrFail<CommerceDeliverySequence>(CommerceDeliverySequence, key);
    if (!Number.isSafeInteger(sequence.position) || sequence.position <= 0) {
        throw new ServiceUnavailableException("Delivery sequence exhausted");
    }
    return { deliveryScope, deliveryPosition: sequence.position };
}

@Injectable()
export class CommerceDeliveryService {
    private readonly environment: Environment;

    constructor(private readonly db: CommerceDatabase, private readonly config: ConfigService) {
        this.environment = config.get("NODE_ENV") === "production" ? "live" : "sandbox";
    }

    async fulfillmentPage(appKey: string, serviceKey: string, cursor?: string): Promise<Page<FulfillmentHandoff>> {
        const scope = scopeKey("fulfillments", appKey, serviceKey, this.environment);
        const position = this.readPosition(scope, cursor);
        return this.db.snapshot(async manager => {
            const rows = await manager.find(CommerceFulfillment, { where: { deliveryScope: scope, deliveryPosition: MoreThan(position) },
                order: { deliveryPosition: "ASC" }, take: pageSize });
            const items: FulfillmentHandoff[] = [];
            for (const { orderNo, paymentMode } of rows) {
                const period = await manager.findOne(CommerceBillingPeriod, { orderNo });
                items.push({ orderNo, periodId: period?.periodId ?? null, mode: paymentMode! });
            }
            return { items, nextCursor: this.cursor(scope, rows[rows.length - 1]?.deliveryPosition ?? position) };
        });
    }

    async refundPage(appKey: string, serviceKey: string, cursor?: string): Promise<Page<RefundChange>> {
        const scope = scopeKey("refund-changes", appKey, serviceKey, this.environment);
        const position = this.readPosition(scope, cursor);
        return this.db.snapshot(async manager => {
            const rows = await manager.find(CommerceRefund, { where: { deliveryScope: scope, deliveryPosition: MoreThan(position), status: "approved" },
                order: { deliveryPosition: "ASC" }, take: pageSize });
            const items: RefundChange[] = [];
            for (const { orderNo, refundId, amountMinor, currency, paymentMode } of rows) {
                const period = await manager.findOne(CommerceBillingPeriod, { orderNo });
                items.push({ orderNo, refundId, amountMinor, currency, periodId: period?.periodId ?? null, mode: paymentMode });
            }
            return { items, nextCursor: this.cursor(scope, rows[rows.length - 1]?.deliveryPosition ?? position) };
        });
    }

    private cursor(scope: string, position: number): string {
        const secret = this.config.get<string>("GATEWAY_CONTEXT_SECRET");
        if (!secret) throw new ServiceUnavailableException("Delivery cursor signing is not configured");
        const signature = createHmac("sha256", secret).update(`commerce-delivery-v1:${scope}:${position}`).digest("hex");
        return `${position}.${signature}`;
    }

    private readPosition(scope: string, cursor?: string): number {
        if (cursor === undefined) return 0;
        if (typeof cursor === "string" && /^(0|[1-9]\d{0,15})\.[a-f0-9]{64}$/.test(cursor)) {
            const position = Number(cursor.split(".")[0]);
            if (Number.isSafeInteger(position) && timingSafeEqual(Buffer.from(cursor), Buffer.from(this.cursor(scope, position)))) {
                return position;
            }
        }
        throw new BadRequestException("Invalid delivery cursor for this application, environment or service");
    }
}
