import type { CheckoutLink, CommerceExtension, CommerceExtensions, CommerceTransactionDraft, PrepareCommerceTransaction, FulfillmentHandoff, FulfillmentView, OrderVerification, Page, PaymentView, RefundChange, RefundView } from "@mosaic-base/commerce-contract";
import type { MosaicServiceClient } from "@mosaic-base/server-sdk";

interface CommerceEnvelope<T> {
    code: number;
    msg?: string;
    data: T;
}

export class CommerceServiceSdk {
    private readonly root: string;

    constructor(private readonly client: Pick<MosaicServiceClient, "call">, appKey: string) {
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(appKey)) throw new TypeError("Invalid Commerce app key");
        this.root = `/v1/apps/${appKey}`;
    }

    getProductExtensions(productCode: string): Promise<CommerceExtensions> {
        return this.request(`/products/${encodeURIComponent(productCode)}/extensions`);
    }

    replaceProductExtensions(productCode: string, extensions: CommerceExtensions): Promise<CommerceExtensions> {
        return this.request(`/products/${encodeURIComponent(productCode)}/extensions`, "PUT", { extensions });
    }

    writeProductExtension(productCode: string, serviceKey: string, extension: CommerceExtension): Promise<CommerceExtensions> {
        return this.replaceProductExtensions(productCode, { [serviceKey]: extension });
    }

    prepareTransaction(input: PrepareCommerceTransaction): Promise<CommerceTransactionDraft> {
        return this.request("/transactions", "POST", input);
    }

    /** Launch the checkout for a draft prepared by this service and bound to its buyer. */
    createCheckout(quoteId: string): Promise<CheckoutLink> {
        return this.request("/checkouts", "POST", { quoteId });
    }

    getOrder(orderNo: string): Promise<OrderVerification> {
        return this.request(`/orders/${encodeURIComponent(orderNo)}`);
    }

    getPayment(orderNo: string, paymentId: string): Promise<PaymentView> {
        return this.request(`/orders/${encodeURIComponent(orderNo)}/payments/${encodeURIComponent(paymentId)}`);
    }

    listFulfillments(cursor?: string): Promise<Page<FulfillmentHandoff>> {
        return this.request("/fulfillments", "GET", undefined, cursor ? { cursor } : undefined);
    }

    listRefundChanges(cursor?: string): Promise<Page<RefundChange>> {
        return this.request("/refund-changes", "GET", undefined, cursor ? { cursor } : undefined);
    }

    requestRefund(orderNo: string, input: { requestId: string; amountMinor: number; reason: string }): Promise<RefundView> {
        return this.request(`/orders/${encodeURIComponent(orderNo)}/refunds`, "POST", input);
    }

    recoverRefund(orderNo: string, refundId: string): Promise<RefundView> {
        return this.request(`/orders/${encodeURIComponent(orderNo)}/refunds/${encodeURIComponent(refundId)}/recover`, "POST");
    }

    reportFulfillment(orderNo: string, receipt: string): Promise<FulfillmentView> {
        return this.request(`/orders/${encodeURIComponent(orderNo)}/fulfillment`, "PUT", { receipt });
    }

    private async request<T>(path: string, method = "GET", body?: object, query?: Record<string, string>): Promise<T> {
        const { data } = await this.client.call<CommerceEnvelope<T>>({
            scope: "commerce", targetServiceKey: "order-service", path: this.root + path, method, body, query,
        });
        if (!data || data.code !== 200) throw new Error(data?.msg || "Invalid Commerce response");
        return data.data;
    }
}
