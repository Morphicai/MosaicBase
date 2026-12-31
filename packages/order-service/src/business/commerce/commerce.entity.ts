import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { BillingContact, BillingPeriodView, ChannelBinding, ChannelPriceOption, ChannelPricing, CommerceExtensions, FulfillmentView, OrderKind, OrderQuote,
    OrderStatus, PaymentMode, PaymentStatus, Product, ProductSnapshot, ProductText, ProviderCapabilityRef, ProviderConnection, ProviderEvent, ProviderNotification, ProviderSubscription,
    CheckoutExecutionMode, CheckoutOperation, ConnectionExecutionOrigin,
    ReceiptEvidence, RefundView }
    from "@mosaic-base/commerce-contract";

const minorUnits = { to: (value: number) => value, from: (value: number | string) => Number(value) };

@Entity("op_biz_product")
export class CommerceProduct implements Product {
    @Column("int", { name: "sales_epoch", default: 1 }) salesEpoch?: number;
    @Column("simple-json", { name: "published_content", nullable: true }) publishedContent?: PublishedProductContent | null;
    @Column("varchar", { name: "type_key", length: 80, nullable: true }) typeKey?: string | null;
    @Column("varchar", { name: "category_key", length: 60, nullable: true }) categoryKey?: string | null;
    @Column("int", { name: "category_revision", nullable: true }) categoryRevision?: number | null;
    @Column("simple-json", { nullable: true }) presentation?: ProductPresentation | null;
    @Column("simple-json", { nullable: true }) translations?: Record<string, ProductText>;
    @Column("simple-json", { nullable: true }) extensions?: CommerceExtensions;
    @PrimaryColumn("varchar", { name: "app_key", length: 50 }) appKey: string;
    @PrimaryColumn("varchar", { name: "product_code", length: 80 }) productCode: string;
    @Column("varchar", { length: 160 }) name: string;
    @Column("int") version: number;
    @Column("varchar", { name: "fulfillment_key", length: 60 }) fulfillmentKey?: string;
    @Column("varchar", { name: "fulfillment_service_key", length: 80, nullable: true }) fulfillmentServiceKey?: string;
    @Column("varchar", { length: 8 }) status: Product["status"];
    @Column("varchar", { name: "purchase_type", length: 12 }) purchaseType: Product["purchaseType"];
    @Column("varchar", { name: "subscription_group", length: 60, nullable: true }) subscriptionGroup?: string | null;
    @Column("varchar", { name: "billing_interval", length: 8, nullable: true }) billingInterval: Product["billingInterval"];
}

@Entity("op_biz_provider_connection")
@Index("ix_commerce_connection_app", ["appKey"])
export class CommerceProviderConnection implements ProviderConnection {
    @PrimaryColumn("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "provider_code", length: 50 }) providerCode: string;
    @Column("varchar", { length: 8 }) mode: PaymentMode;
    @Column("varchar", { name: "account_label", length: 128 }) accountLabel: string;
    @Column("varchar", { name: "account_id", length: 96, nullable: true }) accountId?: string;
    @Column("simple-json", { nullable: true }) capability?: ProviderCapabilityRef;
    @Column("varchar", { name: "checkout_origin", length: 255, nullable: true }) checkoutOrigin: string | null;
    @Column("simple-json", { name: "execution_origins", nullable: true }) executionOrigins?: ConnectionExecutionOrigin[] | null;
    @Column("simple-json", { name: "sales_check", nullable: true }) salesCheck?: {
        checkedAt: string; passed: boolean; version: string | null; checks: { key: string; passed: boolean }[];
        configuration?: string;
    } | null;
    @Column("boolean", { name: "sales_enabled" }) salesEnabled: boolean;
    @Column("int", { name: "sales_revision", default: 0 }) salesRevision: number;
}

@Entity("op_biz_channel_binding")
@Index("uq_commerce_channel_binding", ["appKey", "productCode", "connectionId"], { unique: true })
export class CommerceChannelBinding implements ChannelBinding {
    @PrimaryColumn("varchar", { name: "binding_id", length: 36 }) bindingId: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "product_code", length: 80 }) productCode: string;
    @Column("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @Column("int") version: number;
    @Column("boolean") enabled: boolean;
    @Column("simple-json") pricing: ChannelPricing;
    @Column("simple-json", { nullable: true }) priceOptions?: ChannelPriceOption[] | null;
    @Column("varchar", { name: "reviewed_by", length: 128 }) reviewedBy: string;
    @Column("varchar", { name: "reviewed_at", length: 24 }) reviewedAt: string;
}

@Entity("op_biz_quote")
export class CommerceQuote {
    @Column("varchar", { name: "checkout_session_id", length: 36, nullable: true }) checkoutSessionId?: string;
    @Index("uq_commerce_external_quote_request", { unique: true })
    @Column("varchar", { name: "external_request_key", length: 64, nullable: true }) externalRequestKey?: string;
    @Column("simple-json", { name: "external_purchase", nullable: true }) externalPurchase?: {
        fingerprint: string;
        businessServiceKey?: string;
        product: ProductSnapshot;
        extensions?: CommerceExtensions;
        salesRevision: number;
    };
    @PrimaryColumn("varchar", { name: "quote_id", length: 36 }) quoteId: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "realm_key", length: 100 }) realmKey: string;
    @Column("varchar", { name: "user_id", length: 128 }) userId: string;
    @Column("simple-json") snapshot: OrderQuote & { productTerms?: ReturnType<typeof import("./commerce-markets").quotedProductTerms> };
    @Column("int", { name: "product_version" }) productVersion: number;
    @Column("simple-json", { nullable: true }) billing: BillingContact | null;
}

@Entity("op_biz_order")
@Index("uq_commerce_purchase_request", ["appKey", "realmKey", "userId", "requestId"], { unique: true })
@Index("ix_commerce_order_app_created", ["appKey", "createdAt", "orderNo"])
@Index("uq_commerce_order_quote", ["quoteId"], { unique: true })
export class CommerceOrder {
    @Column("varchar", { name: "business_service_key", length: 80, nullable: true }) businessServiceKey?: string;
    @PrimaryColumn("varchar", { name: "order_no", length: 36 }) orderNo: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "realm_key", length: 100 }) realmKey: string;
    @Column("varchar", { name: "user_id", length: 128 }) userId: string;
    @Column("varchar", { name: "request_id", length: 128 }) requestId: string;
    @Column("simple-json") product: ProductSnapshot;
    @Column("varchar", { name: "quote_id", length: 36, nullable: true }) quoteId: string | null;
    @Column("varchar", { length: 8 }) status: OrderStatus;
    @Column("varchar", { length: 24 }) kind: OrderKind;
    @Column("varchar", { name: "provider_code", length: 50 }) providerCode: string;
    @Column("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @Column("varchar", { length: 8 }) mode: PaymentMode;
    @Column("varchar", { name: "created_at", length: 24 }) createdAt: string;
    @Column("varchar", { name: "paid_at", length: 24, nullable: true }) paidAt: string | null;
}

export type PaymentCheckoutEntry = {
    origin: string;
    prefix: string;
    clientId?: string;
    checkoutUrl?: string;
    mode?: CheckoutExecutionMode;
    executionOrigin?: string;
    recoveryUrl?: string;
    connectionId?: string;
    checkoutId?: string;
};

@Entity("op_biz_payment")
@Index("uq_commerce_payment_slot", ["orderNo", "slot"], { unique: true })
@Index("uq_commerce_payment_retry", ["orderNo", "source"], { unique: true })
@Index("uq_commerce_payment_attempt", ["orderNo", "attempt"], { unique: true })
@Index("uq_commerce_provider_attempt", ["orderNo", "externalAttemptId"], { unique: true })
export class CommercePayment {
    @PrimaryColumn("varchar", { name: "payment_id", length: 36 }) paymentId: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "order_no", length: 36 }) orderNo: string;
    @Column("varchar", { length: 36 }) source: string;
    @Column("int") attempt: number;
    @Column("int", { nullable: true }) slot: number | null;
    @Column("varchar", { name: "provider_code", length: 50 }) providerCode: string;
    @Column("varchar", { length: 8 }) mode: PaymentMode;
    @Column("bigint", { name: "amount_minor", transformer: minorUnits }) amountMinor: number;
    @Column("varchar", { length: 3 }) currency: string;
    @Column("varchar", { length: 10 }) status: PaymentStatus;
    @Column("varchar", { name: "external_ref", length: 192, nullable: true }) externalRef: string | null;
    @Column("varchar", { name: "external_attempt_id", length: 192, nullable: true }) externalAttemptId: string | null;
    @Column("varchar", { name: "provider_creation_started_at", length: 24, nullable: true }) providerCreationStartedAt?: string | null;
    @Column("varchar", { name: "provider_checkout_released_at", length: 24, nullable: true }) providerCheckoutReleasedAt?: string | null;
    @Column("simple-json", { name: "checkout_entry", nullable: true })
    checkoutEntry?: PaymentCheckoutEntry | null;
    @Column("simple-json", { name: "provider_checkout_identity", nullable: true }) providerCheckoutIdentity?: { customerId: string; addressId: string };
    @Column("simple-json", { name: "receipt_evidence", nullable: true }) receiptEvidence?: ReceiptEvidence;
    @Column("varchar", { length: 10, nullable: true }) verification?: "pending" | "confirmed" | "review";
}

@Entity("op_biz_provider_transaction")
export class CommerceProviderTransaction {
    @PrimaryColumn("varchar", { name: "provider_code", length: 50 }) providerCode: string;
    @PrimaryColumn("varchar", { length: 8 }) mode: PaymentMode;
    @PrimaryColumn("varchar", { name: "account_id", length: 96 }) accountId: string;
    @PrimaryColumn("varchar", { name: "external_ref", length: 192 }) externalRef: string;
    @Column("varchar", { name: "payment_id", length: 36 }) paymentId: string;
}

@Entity("op_biz_provider_notification")
@Index("ix_commerce_notification_work", ["processedAt", "nextAttemptAt"])
export class CommerceProviderNotification {
    @PrimaryColumn("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @PrimaryColumn("varchar", { name: "event_id", length: 36 }) eventId: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "received_at", length: 24, nullable: true }) receivedAt?: string;
    @Column("varchar", { length: 24, nullable: true }) outcome?: string;
    @Column("varchar", { name: "diagnostic_reason", length: 40, nullable: true }) diagnosticReason?: string | null;
    @Column("simple-json") notification: ProviderNotification | ProviderEvent;
    @Column("int") attempts: number;
    @Column("varchar", { name: "next_attempt_at", length: 24 }) nextAttemptAt: string;
    @Column("varchar", { name: "processed_at", length: 24, nullable: true }) processedAt: string | null;
}

@Entity("op_biz_order_fulfillment")
@Index("uq_commerce_fulfillment_position", ["deliveryScope", "deliveryPosition"], { unique: true })
export class CommerceFulfillment implements FulfillmentView {
    @PrimaryColumn("varchar", { name: "order_no", length: 36 }) orderNo: string;
    @Column("varchar", { length: 10 }) status: FulfillmentView["status"];
    @Column("int") attempts: number;
    @Column("varchar", { length: 160, nullable: true }) error: string | null;
    @Column("varchar", { length: 80, nullable: true }) receipt: string | null;
    @Column("varchar", { name: "fulfilled_at", length: 24, nullable: true }) fulfilledAt: string | null;
    @Column("varchar", { name: "delivery_scope", length: 64, nullable: true }) deliveryScope?: string;
    @Column("bigint", { name: "delivery_position", nullable: true, transformer: minorUnits }) deliveryPosition?: number;
    @Column("varchar", { name: "payment_mode", length: 8, nullable: true }) paymentMode?: PaymentMode;
}

@Entity("op_biz_delivery_sequence")
export class CommerceDeliverySequence {
    @PrimaryColumn("varchar", { name: "scope_key", length: 64 }) scopeKey: string;
    @Column("bigint", { transformer: minorUnits }) position: number;
}

@Entity("op_biz_refund")
@Index("ix_commerce_refund_order", ["orderNo"])
@Index("uq_commerce_refund_request", ["orderNo", "requestId"], { unique: true })
@Index("uq_commerce_external_refund", ["connectionId", "externalRefundId"], { unique: true })
@Index("uq_commerce_refund_position", ["deliveryScope", "deliveryPosition"], { unique: true })
export class CommerceRefund implements RefundView {
    @PrimaryColumn("varchar", { name: "refund_id", length: 36 }) refundId: string;
    @Column("varchar", { name: "order_no", length: 36 }) orderNo: string;
    @Column("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @Column("varchar", { name: "external_refund_id", length: 192, nullable: true }) externalRefundId: string | null;
    @Column("varchar", { length: 20 }) status: RefundView["status"];
    @Column("bigint", { name: "amount_minor", transformer: minorUnits }) amountMinor: number;
    @Column("varchar", { length: 3 }) currency: string;
    @Column("varchar", { name: "payment_mode", length: 8 }) paymentMode: PaymentMode;
    @Column("varchar", { name: "request_id", length: 36, nullable: true }) requestId?: string;
    @Column("varchar", { length: 160, nullable: true }) reason?: string;
    @Column("varchar", { name: "requested_by", length: 128, nullable: true }) requestedBy?: string;
    @Column("varchar", { name: "delivery_scope", length: 64, nullable: true }) deliveryScope?: string;
    @Column("bigint", { name: "delivery_position", nullable: true, transformer: minorUnits }) deliveryPosition?: number;
}

@Entity("op_biz_order_event")
@Index("ix_commerce_event_order", ["orderNo", "createdAt"])
export class CommerceEvent {
    @PrimaryColumn("varchar", { length: 36 }) id: string;
    @Column("varchar", { name: "order_no", length: 36 }) orderNo: string;
    @Column("varchar", { name: "payment_id", length: 36, nullable: true }) paymentId: string | null;
    @Column("varchar", { name: "refund_id", length: 36, nullable: true }) refundId?: string | null;
    @Column("varchar", { length: 40 }) type: string;
    @Column("varchar", { name: "actor_id", length: 128, nullable: true }) actorId?: string | null;
    @Column("varchar", { length: 160, nullable: true }) reason: string | null;
    @Column("varchar", { name: "created_at", length: 24 }) createdAt: string;
}

@Entity("op_biz_subscription")
@Index("uq_commerce_first_order", ["initialOrderNo"], { unique: true })
@Index("uq_commerce_provider_subscription", ["connectionId", "externalSubscriptionId"], { unique: true })
export class CommerceSubscription {
    @PrimaryColumn("varchar", { name: "subscription_id", length: 36 }) subscriptionId: string;
    @Column("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { name: "realm_key", length: 100 }) realmKey: string;
    @Column("varchar", { name: "user_id", length: 128 }) userId: string;
    @Column("varchar", { name: "initial_order_no", length: 36 }) initialOrderNo: string;
    @Column("simple-json") product: ProductSnapshot;
    @Column("varchar", { name: "provider_code", length: 50 }) providerCode: string;
    @Column("varchar", { length: 8 }) mode: PaymentMode;
    @Column("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @Column("varchar", { name: "external_subscription_id", length: 192 }) externalSubscriptionId: string;
    @Column("bigint", { transformer: { to: (value: number) => value, from: (value: string | number) => Number(value) } }) revision: number;
    @Column("varchar", { length: 12 }) status: ProviderSubscription["status"];
    @Column("varchar", { name: "next_charge_at", length: 24, nullable: true }) nextChargeAt: string | null;
    @Column("varchar", { name: "cancel_effective_at", length: 24, nullable: true }) cancelEffectiveAt: string | null;
}

@Entity("op_biz_billing_period")
@Index("uq_commerce_period_order", ["orderNo"], { unique: true })
@Index("uq_commerce_provider_transaction", ["connectionId", "externalTransactionId"], { unique: true })
@Index("uq_commerce_subscription_period", ["subscriptionId", "startsAt", "endsAt"], { unique: true })
export class CommerceBillingPeriod implements BillingPeriodView {
    @PrimaryColumn("varchar", { name: "period_id", length: 36 }) periodId: string;
    @Column("varchar", { name: "subscription_id", length: 36 }) subscriptionId: string;
    @Column("varchar", { name: "connection_id", length: 80 }) connectionId: string;
    @Column("varchar", { name: "order_no", length: 36 }) orderNo: string;
    @Column("varchar", { name: "external_transaction_id", length: 192 }) externalTransactionId: string;
    @Column("varchar", { name: "starts_at", length: 24 }) startsAt: string;
    @Column("varchar", { name: "ends_at", length: 24 }) endsAt: string;
    @Column("varchar", { name: "paid_at", length: 24, nullable: true }) paidAt: string | null;
}

@Entity("op_biz_subscription_group_slot")
export class CommerceSubscriptionGroupSlot {
    @PrimaryColumn("varchar", { length: 64 }) key: string;
    @Column("varchar", { name: "order_no", length: 36 }) orderNo: string;
}

export type CheckoutHandoffBinding = {
    checkoutPath: string;
    publicOrigin: string;
    applicationKey: string;
    checkoutReturnPath?: string;
    checkoutReturnBinding?: string;
    delegatedOperations: CheckoutOperation[];
    delegatedConnections?: string[];
    sourceVersion?: number;
    originProtocol?: "v1" | "v2";
    issuedAt: string;
    expiresAt: string;
};

export type CheckoutSource = {
    kind: "product" | "draft" | "order";
    publicOrigin: string;
    checkoutPath?: string | null;
    applicationKey?: string;
    checkoutReturnPath?: string;
    checkoutReturnBinding?: string;
    shopPath?: string;
    origin?: string;
    site?: { origin: string; prefix: string; clientId: string; version?: number; resourceKeys?: string[] };
    serviceKey?: string;
};

@Entity("op_biz_checkout")
@Index("uq_commerce_checkout_order_request", ["appKey", "realmKey", "userId", "orderRequestHash"], { unique: true })
export class CommerceCheckout {
    @PrimaryColumn("varchar", { length: 36 }) sessionId: string;
    @Index("uq_commerce_checkout_request", { unique: true })
    @Column("varchar", { length: 64 }) requestKey: string;
    @Column("varchar", { length: 50 }) appKey: string;
    @Column("varchar", { length: 100 }) realmKey: string;
    @Column("varchar", { length: 128 }) userId: string;
    @Column("varchar", { length: 80 }) productCode: string;
    @Column("simple-json") source: CheckoutSource;
    @Column("varchar", { length: 36, nullable: true }) quoteId: string | null;
    @Index("uq_commerce_checkout_order", { unique: true })
    @Column("varchar", { length: 36, nullable: true }) orderNo: string | null;
    @Column("varchar", { length: 24 }) expiresAt: string;
    @Column("int", { default: 1 }) revision?: number;
    @Column("varchar", { length: 24, nullable: true }) createdAt?: string | null;
    @Column("varchar", { length: 64, nullable: true }) fingerprint?: string | null;
    @Column("varchar", { length: 64, nullable: true }) orderRequestHash?: string | null;
    @Column("simple-json", { nullable: true }) handoff?: CheckoutHandoffBinding | null;
}

@Entity("op_biz_commerce_app")
export class CommerceAppRecord {
    @PrimaryColumn("varchar", { name: "app_key", length: 50 }) appKey: string;
    @Column("varchar", { length: 64, nullable: true }) applicationKey?: string;
    @Column("varchar", { length: 100 }) realmKey: string;
    @Column("varchar", { length: 255 }) publicOrigin: string;
    @Column("varchar", { length: 64, nullable: true }) checkoutPath?: string | null;
    @Column("varchar", { length: 255, nullable: true }) checkoutReturnPath?: string | null;
    @Column("varchar", { length: 64, nullable: true }) checkoutReturnBinding?: string | null;
    @Index("ix_commerce_shop_scope")
    @Column("varchar", { length: 50, nullable: true }) shopScope?: string;
    @Column("varchar", { length: 64, nullable: true }) shopPath?: string;
    @Column("simple-json") adminIds: string[];
    @Column("simple-json") serviceKeys: string[];
    @Column("simple-json") locales: string[];
    @Column("varchar", { length: 35 }) defaultLocale: string;
    @Column("simple-json") currencies: string[];
    @Column("varchar", { length: 3 }) defaultCurrency: string;
    @Column("boolean") salesEnabled: boolean;
    @Column("int") revision: number;
    @Column("boolean", { default: true }) legacyOneTimeEnabled?: boolean;
}

@Entity("op_biz_commerce_app_audit")
export class CommerceAppAudit {
    @PrimaryColumn("varchar", { length: 36 }) id: string;
    @Column("varchar", { length: 50 }) appKey: string;
    @Column("varchar", { length: 128 }) actor: string;
    @Column("varchar", { length: 24 }) createdAt: string;
    @Column("simple-json") configuration: CommerceAppRecord;
}

@Entity("op_biz_subscription_group")
export class CommerceSubscriptionGroup {
    @PrimaryColumn("varchar", { name: "app_key", length: 50 }) appKey: string;
    @PrimaryColumn("varchar", { name: "group_key", length: 60 }) groupKey: string;
    @Column("varchar", { length: 160 }) name: string;
}

export interface CategoryField {
    key: string;
    type: "text" | "number" | "boolean" | "richText" | "gallery";
    label: string;
    localized: boolean;
    required: boolean;
    public: boolean;
}

export interface PublishedProductContent {
    revision: number;
    name: string;
    categoryKey?: string | null;
    typeKey?: string | null;
    fields: CategoryField[];
    translations?: CommerceProduct["translations"];
    presentation?: ProductPresentation | null;
}

export interface ProductPresentation {
    shared: Record<string, unknown>;
    localized: Record<string, Record<string, unknown>>;
}

@Entity("op_biz_product_category")
export class CommerceProductCategory {
    @Column("varchar", { name: "default_type_key", length: 80, nullable: true }) defaultTypeKey?: string | null;
    @PrimaryColumn("varchar", { name: "app_key", length: 50 }) appKey: string;
    @PrimaryColumn("varchar", { name: "category_key", length: 60 }) categoryKey: string;
    @Column("varchar", { length: 160 }) name: string;
    @Column("int", { name: "sort_order" }) sortOrder: number;
    @Column("int") revision: number;
    @Column("simple-json") fields: CategoryField[];
}

@Entity("op_biz_product_type")
export class CommerceProductType {
    @PrimaryColumn("varchar", { name: "app_key", length: 50 }) appKey: string;
    @PrimaryColumn("varchar", { name: "type_key", length: 80 }) typeKey: string;
    @Column("varchar", { length: 160 }) name: string;
    @Column("int") revision: number;
    @Column("simple-json") fields: CategoryField[];
    @Column("boolean") subscriptions: boolean;
    @Column("varchar", { name: "default_delivery_service", length: 80, nullable: true }) defaultDeliveryService?: string | null;
}

export type StorefrontHandoffPlan = {
    action: "move" | "restore";
    origin: string;
    path: string;
    zoneKey: string;
    restoreOperationId?: string;
    coreFingerprint: string;
    scope: string;
};

export type StorefrontHandoffOperation = {
    operationId: string;
    origin: string;
    path: string;
    inventoryFingerprint: string;
    actor: string;
    preparedAt: string;
    core?: StorefrontHandoffPlan;
    completed?: "committed" | "cancelled";
};

@Entity("op_biz_storefront_handoff")
export class CommerceStorefrontHandoff {
    @PrimaryColumn("int") id: number;
    @Column("int") revision: number;
    @Column("simple-json", { nullable: true }) operation: StorefrontHandoffOperation | null;
}

export const commerceEntities = [CommerceStorefrontHandoff, CommerceCheckout, CommerceProductType, CommerceProductCategory, CommerceSubscriptionGroup, CommerceAppRecord, CommerceAppAudit, CommerceSubscriptionGroupSlot, CommerceProduct, CommerceProviderConnection, CommerceChannelBinding, CommerceQuote,
    CommerceOrder, CommercePayment, CommerceFulfillment, CommerceEvent, CommerceSubscription, CommerceBillingPeriod,
    CommerceDeliverySequence, CommerceRefund, CommerceProviderTransaction, CommerceProviderNotification];
