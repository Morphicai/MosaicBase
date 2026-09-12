import { OrderEntity, OrderStatus } from "../entities/order.entity";

/** 原始 HTTP 回调头，保留供应商验签所需的原始信息。 */
export type PaymentCallbackHeaders = Record<string, string | string[] | undefined>;

/** Mock provider 使用的 JSON 回调样例；真实 provider 可以使用完全不同的 body。 */
export interface PaymentCallbackRequest {
    orderNo: string;
    uid: string;
    amount: number;
    payTime: string;
    platformOrderNo?: string;
    sign: string;
    timestamp: string;
    extrasParams?: Record<string, any>;
}

/** 支付凭证状态。provider 不修改订单，只返回支付结果。 */
export type PaymentCredentialStatus = "pending" | "paid";

/** 创建支付后的统一结果。 */
export interface PaymentCredential {
    providerCode: string;
    status: PaymentCredentialStatus;
    providerOrderNo?: string;
    paymentUrl?: string;
    expiresAt?: Date;
}

/** 验签成功后由 provider 返回的统一支付结果。 */
export interface PaymentCallbackResult {
    orderNo: string;
    uid: string;
    amount: number;
    payTime: Date;
    providerOrderNo?: string;
    extrasParams?: Record<string, any>;
}

/** 主动查询供应商后的统一结果。 */
export interface PaymentQueryResult {
    providerCode: string;
    status: OrderStatus;
    providerOrderNo?: string;
    paidAt?: Date;
}

/**
 * 支付供应商适配器。
 *
 * provider 只负责与外部支付渠道交互并返回结果，不负责订单状态和订单事件留痕。
 */
export interface IPaymentProvider {
    getProviderCode(): string;
    isAvailable(): boolean;
    createPayment(order: OrderEntity): Promise<PaymentCredential>;
    verifyCallback(rawHeaders: PaymentCallbackHeaders, rawBody: Buffer): Promise<PaymentCallbackResult>;
    queryStatus(order: OrderEntity): Promise<PaymentQueryResult>;
    refund?(order: OrderEntity, amount?: number): Promise<PaymentQueryResult>;
}
