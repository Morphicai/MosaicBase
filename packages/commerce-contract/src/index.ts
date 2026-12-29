export interface Money {
    amountMinor: number;
    currency: string;
}

export function isMoney(value: Money): boolean {
    return Number.isSafeInteger(value.amountMinor) && value.amountMinor > 0 && /^[A-Z]{3}$/.test(value.currency);
}

export const BILLING_INTERVAL_MONTHS = { month: 1, quarter: 3, year: 12 } as const;
export type BillingInterval = keyof typeof BILLING_INTERVAL_MONTHS;

export function isBillingInterval(value: unknown): value is BillingInterval {
    return typeof value === "string" && Object.hasOwn(BILLING_INTERVAL_MONTHS, value);
}

export type CommerceJson = null | boolean | number | string | unknown[] | Record<string, unknown>;

export interface CommerceExtension {
    version: number;
    data: Record<string, CommerceJson>;
    buyerFields?: string[];
}

export type CommerceExtensions = Record<string, CommerceExtension>;

export interface ProductText {
    name: string;
    description?: string;
}

export interface ProductTerms {
    appKey: string;
    productCode: string;
    name: string;
    version: number;
    purchaseType: PurchaseType;
    billingInterval: BillingInterval | null;
    fulfillmentServiceKey?: string;
    subscriptionGroup?: string | null;
    extensions?: CommerceExtensions;
    description?: string;
    locale?: string;
}

export interface ProductSnapshot extends ProductTerms, Money { contentRevision?: number; }

export type PurchaseType = "one_time" | "subscription";
export type OrderKind = "one_time" | "subscription_initial" | "subscription_renewal";

export interface Product extends ProductTerms {
    translations?: Record<string, ProductText>;
    status: "draft" | "active" | "inactive" | "archived";
}

export interface Buyer {
    realmKey: string;
    userId: string;
}

export type OrderStatus = "pending" | "paid";
export type PaymentStatus = "pending" | "succeeded" | "failed";
export type PaymentMode = "mock" | "sandbox" | "live";
export type PriceSource = "mosaic" | "provider";

export interface ConnectionRef {
    connectionId: string;
    appKey: string;
    providerCode: string;
    mode: PaymentMode;
    accountId?: string;
    capability?: ProviderCapabilityRef;
}

export interface ConnectionExecutionOrigin {
    origin: string;
    recoveryPath?: string | null;
}

export interface ProviderConnection extends ConnectionRef {
    accountLabel: string;
    checkoutOrigin: string | null;
    executionOrigins?: ConnectionExecutionOrigin[] | null;
    salesEnabled: boolean;
}

export type ChannelPricing =
    | ({ source: "mosaic" } & Money)
    | { source: "provider"; externalProductId: string; externalPriceId: string };

export interface PrepareCommerceTransaction {
    requestId: string;
    userId: string;
    connectionId: string;
    productCode: string;
    name: string;
    locale?: string;
    description?: string;
    pricing: ChannelPricing;
    /** Requested settlement currency for adapters that can quote in more than one currency. */
    currency?: string;
    billing?: BillingContact;
    productExtensions?: CommerceExtensions;
    orderExtensions?: CommerceExtensions;
    /** Opt in to fulfillment and refund delivery for the calling service. */
    handoff?: boolean;
}

export interface CommerceTransactionDraft {
    quoteId: string;
    expiresAt: string;
}

export interface BuyerCommerceTransaction extends CommerceTransactionDraft, QuoteAmounts {
    name: string;
    productExtensions?: CommerceExtensions;
    orderExtensions?: CommerceExtensions;
}

export interface ChannelPriceOption {
    billingInterval?: BillingInterval | null;
    priceOptionId: string;
    pricing: ChannelPricing;
}

export interface ChannelBinding {
    bindingId: string;
    appKey: string;
    productCode: string;
    connectionId: string;
    version: number;
    enabled: boolean;
    pricing: ChannelPricing;
    priceOptions?: ChannelPriceOption[];
}

export interface ChannelOption {
    billingInterval?: BillingInterval | null;
    priceOptionId?: string;
    bindingId: string;
    providerCode: string;
    mode: PaymentMode;
    price: Money | null;
    /** Supplier catalog amount for display. Checkout still requires a quote. */
    displayPrice?: Money;
    /** Resolved payable total for the built-in checkout context. Recheck it on purchase. */
    checkoutPrice?: Money;
    /** Whether the built-in sandbox checkout can supply its own test billing details. */
    demoBilling?: boolean;
    label?: string;
}

export interface Page<T> {
    items: T[];
    nextCursor: string | null;
}

export interface ProviderProduct {
    externalProductId: string;
    name: string;
    status: "active" | "archived";
}

export interface ProviderPrice extends Money {
    externalPriceId: string;
    externalProductId: string;
    name: string;
    status: "active" | "archived";
    purchaseType: PurchaseType;
    billingInterval: BillingInterval | "other" | null;
    hasTrial: boolean;
    /** Declared by the supplier when the catalog price includes tax. */
    taxInclusive?: true;
}

export interface ProviderCatalog {
    listProducts(connection: ConnectionRef, cursor?: string): Promise<Page<ProviderProduct>>;
    getProduct(connection: ConnectionRef, externalProductId: string): Promise<ProviderProduct>;
    listPrices(connection: ConnectionRef, externalProductId: string, cursor?: string): Promise<Page<ProviderPrice>>;
    getPrice(connection: ConnectionRef, externalPriceId: string): Promise<ProviderPrice>;
}

export interface BillingContact {
    email: string;
    countryCode: string;
    postalCode?: string;
}

export interface QuoteAmounts extends Money {
    subtotalMinor: number;
    taxMinor: number;
}

export interface PurchaseQuote extends QuoteAmounts {
    billingInterval?: BillingInterval | null;
    priceOptionId?: string;
    display?: ProductText & { locale?: string; contentRevision?: number };
    quoteId: string;
    productCode: string;
    bindingId: string;
    providerCode: string;
    mode: PaymentMode;
    expiresAt: string;
}

export interface OrderQuote extends PurchaseQuote {
    connection: ConnectionRef;
    bindingVersion: number;
    pricing: ChannelPricing;
}

export interface ProviderQuoteRequest {
    connection: ConnectionRef;
    price: Extract<ChannelPricing, { source: "provider" }>;
    requestedCurrency?: string;
    billing: BillingContact;
}

export type ProviderPricePreviewRequest = Omit<ProviderQuoteRequest, "billing"> & {
    address: Pick<BillingContact, "countryCode" | "postalCode">;
};

export interface ProviderCapabilityRef {
    serviceKey: string;
    scope: string;
    capabilityId: string;
    contractMajor: number;
}

/** Short-lived entry point. The buyer must still authenticate on the checkout origin. */
export interface CheckoutLink {
    sessionId: string;
    url: string;
    expiresAt: string;
}

export interface CheckoutSession {
    paymentId: string;
    expiresAt: string;
    origin: string;
}

export interface BrowserCheckoutAction extends CheckoutSession {
    type: "browser-mf";
    capabilityId: string;
    contractMajor: number;
    scope: string;
    context: string;
    checkoutId?: string;
    orderNo?: string;
}

export interface RedirectCheckoutAction extends CheckoutSession {
    type: "redirect";
    url: string;
    checkoutId?: string;
    orderNo?: string;
}

export type FederatedCheckoutAction = BrowserCheckoutAction | RedirectCheckoutAction;

export interface PaddleCheckoutAction {
    type: "paddle";
    transactionId: string;
    clientToken: string;
    mode: "sandbox" | "live";
    origin: string;
    paymentId?: string;
    expiresAt?: string;
    checkoutId?: string;
    orderNo?: string;
}

export interface MockCheckoutAction {
    type: "mock";
    paymentId: string;
    expiresAt: string;
    execution: "manual" | "automatic";
    origin?: string;
    checkoutId?: string;
    orderNo?: string;
}

export type CheckoutAction = FederatedCheckoutAction | PaddleCheckoutAction | MockCheckoutAction;

export type CheckoutStartInput =
    | { kind: "product"; productCode: string; requestId: string }
    | { kind: "draft"; quoteId: string }
    | { kind: "order"; orderNo: string };

export type CheckoutKind = CheckoutStartInput["kind"];

export type CheckoutPhase =
    | "selecting"
    | "quoted"
    | "payable"
    | "reserved"
    | "awaitingBuyer"
    | "verifying"
    | "review"
    | "failed"
    | "paid";

export type CheckoutOperation =
    | "quote"
    | "confirm"
    | "handoff"
    | "pay"
    | "retry"
    | "refresh"
    | "complete"
    | "cancel";

export type CheckoutExecutionMode = "same_page" | "hosted" | "redirect" | "automatic";
export type CheckoutPayPreference = "auto" | "hosted";

export type CheckoutUnavailableReason =
    | "no_execution_path"
    | "origin_not_approved"
    | "hosted_unavailable"
    | "sales_paused"
    | "environment_disabled"
    | "currency_unavailable"
    | "connection_outside_grant";

export type CheckoutErrorCode =
    | "sign_in"
    | "forbidden"
    | "not_found"
    | "revision_conflict"
    | "quote_changed"
    | "checkout_expired"
    | "channel_unavailable"
    | "checkout_unavailable"
    | "conflict"
    | "invalid_request"
    | "service_unavailable"
    | "transport"
    | "session_changed";

export interface CheckoutChannelOption extends Pick<ChannelOption,
    "bindingId" | "priceOptionId" | "billingInterval" | "label" | "mode" | "price" | "displayPrice" | "checkoutPrice" | "demoBilling"> {
    available: boolean;
    executionModes?: CheckoutExecutionMode[];
    unavailableReason?: CheckoutUnavailableReason;
}

export interface CheckoutQuoteView extends QuoteAmounts {
    quoteId: string;
    billingInterval?: BillingInterval | null;
    bindingId: string;
    priceOptionId?: string;
    mode: PaymentMode;
    expiresAt: string;
}

export interface CheckoutPaymentSummary extends Money {
    paymentId: string;
    mode: PaymentMode;
    status: PaymentStatus;
    executionMode?: CheckoutExecutionMode;
    retryable?: boolean;
}

export interface CheckoutOrderSummary extends Money {
    orderNo: string;
    status: OrderStatus;
    verification: "pending" | "confirmed" | "review";
    paidAt: string | null;
    payment: CheckoutPaymentSummary | null;
}

export interface CheckoutReference {
    checkoutId: string;
    revision: number;
    expiresAt: string;
    allowedOperations: CheckoutOperation[];
}

export interface RestrictedCheckoutReceipt extends CheckoutReference {
    restricted: true;
}

/** Read-only checkout state projection. Never includes executable payment action data. */
export interface CheckoutSnapshot extends CheckoutReference {
    restricted?: false;
    appKey: string;
    kind: CheckoutKind;
    phase: CheckoutPhase;
    expired: boolean;
    productCode: string;
    name?: string;
    channels?: CheckoutChannelOption[];
    quote?: CheckoutQuoteView | null;
    order?: CheckoutOrderSummary | null;
    returnUrl?: string | null;
    checkoutPath?: string | null;
    unavailableReason?: CheckoutUnavailableReason | null;
}

export type CheckoutCreateResult = CheckoutSnapshot | RestrictedCheckoutReceipt;

export function isRestrictedCheckout(value: CheckoutCreateResult): value is RestrictedCheckoutReceipt {
    return value.restricted === true;
}

/** Short-lived platform handoff link. Valid before order confirmation and never carries supplier execution data. */
export interface CheckoutHandoff {
    type: "handoff";
    checkoutId: string;
    revision: number;
    url: string;
    origin: string;
    expiresAt: string;
}

export interface BoundCheckoutActionBase {
    checkoutId: string;
    orderNo: string;
    paymentId: string;
    expiresAt: string;
    origin: string;
}

export interface HandoffPaymentAction {
    type: "handoff";
    checkoutId: string;
    url: string;
    origin: string;
    expiresAt: string;
    orderNo?: string;
    paymentId?: string;
}

export interface ProviderRedirectAction extends BoundCheckoutActionBase {
    type: "redirect";
    url: string;
}

export interface PaddlePaymentAction extends BoundCheckoutActionBase {
    type: "paddle";
    transactionId: string;
    clientToken: string;
    mode: "sandbox" | "live";
}

export interface BrowserMfPaymentAction extends BoundCheckoutActionBase {
    type: "browser-mf";
    capabilityId: string;
    contractMajor: number;
    scope: string;
    context: string;
}

export interface ManualMockPaymentAction extends BoundCheckoutActionBase {
    type: "mock";
    execution: "manual";
    cancelable?: boolean;
}

export type CheckoutPayAction =
    | HandoffPaymentAction
    | ProviderRedirectAction
    | PaddlePaymentAction
    | BrowserMfPaymentAction
    | ManualMockPaymentAction;

export interface CheckoutPayResult {
    snapshot: CheckoutSnapshot;
    action: CheckoutPayAction | null;
}

export interface CheckoutQuoteInput {
    expectedRevision: number;
    bindingId: string;
    priceOptionId?: string;
    locale?: string;
    currency?: string;
    billing?: BillingContact;
    demoBilling?: boolean;
}

export interface CheckoutConfirmInput {
    expectedRevision: number;
    quoteId: string;
}

export interface CheckoutHandoffInput {
    expectedRevision: number;
}

export interface CheckoutPayInput {
    expectedRevision: number;
    retryOf?: string;
    preference?: CheckoutPayPreference;
}

export interface CheckoutFinishInput {
    expectedRevision: number;
    paymentId: string;
}

export interface ReceiptEvidence extends Money {
    externalTransactionId: string;
    externalAttemptId: string | null;
    state: "pending" | "captured" | "failed";
    providerStatus: string;
    capturedAt: string | null;
}

export type RefundStatus = "requested" | "unknown" | "pending_approval" | "approved" | "rejected" | "failed";

export interface RefundView extends Money {
    refundId: string;
    orderNo: string;
    status: RefundStatus;
    externalRefundId: string | null;
}

export interface RefundRequest extends Money {
    connection: ConnectionRef;
    externalTransactionId: string;
    refundId: string;
    reason: string;
}

export interface RefundEvidence extends Money {
    externalTransactionId: string;
    externalRefundId: string;
    status: "pending_approval" | "approved" | "rejected";
    refundId?: string;
}

export interface ProviderNotification {
    eventId: string;
    orderNo: string;
    kind: "payment" | "refund";
    paymentId: string;
    externalRef?: string;
}

export type ProviderEvent = {
    eventId: string;
    connection: Required<Omit<ConnectionRef, "capability">>;
    externalRef: string;
} & ({ kind: "payment"; paymentId: string } |
    { kind: "refund"; refundId: string } |
    { kind: "subscription"; renewal?: { transactionId: string; completed: boolean } });

export interface FulfillmentHandoff {
    orderNo: string;
    periodId: string | null;
    mode: PaymentMode;
}

export interface RefundChange extends Money {
    refundId: string;
    orderNo: string;
    periodId: string | null;
    mode: PaymentMode;
}

export interface PaymentRequest extends Money {
    appKey: string;
    orderNo: string;
    paymentId: string;
    buyer: Buyer;
    providerCode: string;
    mode: PaymentMode;
    productCode: string;
    attempt: number;
    billingInterval?: BillingInterval;
    externalRef?: string;
    quote?: OrderQuote;
    billing?: BillingContact;
    /** Hosted checkout page to return to after provider interaction. Return never confirms payment. */
    checkoutReturnUrl?: string;
    providerCreationStartedAt?: string;
    providerCheckoutIdentity?: { customerId: string; addressId: string };
}

export interface PaymentResult extends PaymentRequest {
    status: PaymentStatus;
    externalRef?: string;
    evidence?: ReceiptEvidence;
    verification?: "review";
    checkout?: CheckoutAction;
    initialSubscription?: { subscription: ProviderSubscription; transaction: ProviderSubscriptionTransaction };
}

export interface ProviderConnectionInspection {
    accountId: string;
    /** A checkout readiness result checks configuration without creating a transaction. */
    checkoutReady?: boolean;
    /** Verifies delivery authorization against the receiving runtime when events are supported. */
    eventsReady?: boolean;
    /** Verifies the supplier can read a transaction through its lookup path. */
    transactionLookupReady?: boolean;
}

export interface PaymentProvider {
    getProviderCode(): string;
    readonly mode: PaymentMode;
    readonly modes?: readonly PaymentMode[];
    readonly priceSources?: readonly PriceSource[];
    readonly catalog?: ProviderCatalog;
    inspectConnection?(connection: ConnectionRef): Promise<ProviderConnectionInspection>;
    validateSales?(connection: ProviderConnection): Promise<void>;
    quote?(request: ProviderQuoteRequest): Promise<QuoteAmounts>;
    previewPrice?(request: ProviderPricePreviewRequest): Promise<QuoteAmounts>;
    /** Providers that prepare a bound transaction before a one-time create operation. */
    preparePayment?(request: PaymentRequest, checkoutUrl: string): Promise<{
        identity: NonNullable<PaymentRequest["providerCheckoutIdentity"]>;
        submit(): Promise<PaymentResult>;
    }>;
    checkoutAction?(connection: ProviderConnection, result: PaymentResult): CheckoutAction | undefined;
    completeCheckout?(request: PaymentRequest): Promise<PaymentResult>;
    closeCheckout?(request: PaymentRequest): Promise<PaymentResult>;
    refunds?: {
        readonly idempotentRequest?: boolean;
        request(request: RefundRequest): Promise<RefundEvidence>;
        query(request: RefundRequest): Promise<RefundEvidence | null>;
        list?(connection: ConnectionRef, externalTransactionId: string): Promise<RefundEvidence[]>;
    };
    verifyNotification?(connection: ConnectionRef, rawBody: Uint8Array, signature: string): ProviderNotification | null;
    isAvailable(): boolean;
    /** Reusing paymentId resumes the same provider attempt. */
    pay(request: PaymentRequest): Promise<PaymentResult>;
    /** Read the original attempt, without creating or charging a transaction. */
    query(request: PaymentRequest): Promise<PaymentResult>;
}

export interface SubscriptionBinding {
    connectionId: string;
    externalSubscriptionId: string;
    appKey: string;
    buyer: Buyer;
    mode: PaymentMode;
}

export interface ProviderSubscription extends SubscriptionBinding {
    /** Increasing revision of the provider's verified state for this subscription. */
    revision: number;
    status: "active" | "past_due" | "canceled";
    nextChargeAt: string | null;
    cancelEffectiveAt: string | null;
}

export interface ProviderPaymentAttempt {
    externalAttemptId: string;
    status: PaymentStatus;
    paidAt: string | null;
}

export interface ProviderSubscriptionTransaction extends SubscriptionBinding, Money {
    externalTransactionId: string;
    kind: "initial" | "renewal";
    productCode: string;
    startsAt: string;
    endsAt: string;
    attempts: ProviderPaymentAttempt[];
}

export interface SubscriptionPaymentProvider extends PaymentProvider {
    getSubscription(binding: SubscriptionBinding, originalPayment?: PaymentRequest): Promise<ProviderSubscription>;
    listRenewals(binding: SubscriptionBinding, originalPayment?: PaymentRequest): Promise<ProviderSubscriptionTransaction[]>;
    cancelAtPeriodEnd(binding: SubscriptionBinding, originalPayment?: PaymentRequest): Promise<ProviderSubscription>;
}

/** Operations returned by the Node MF factory for a connection. */
export interface NodePaymentCapability extends Pick<PaymentProvider,
    "pay" | "query" | "catalog" | "quote" | "closeCheckout" | "refunds"> {
    readonly modes: readonly PaymentMode[];
    readonly priceSources: readonly PriceSource[];
    readonly checkout: "browser-mf" | "redirect" | "automatic";
    inspectConnection(connection: ConnectionRef): Promise<ProviderConnectionInspection>;
    readonly subscriptions?: Pick<SubscriptionPaymentProvider, "getSubscription" | "listRenewals" | "cancelAtPeriodEnd">;
}

/** Checkout UI returns control to the host, which reads authoritative order state. */
export interface BrowserPaymentCapability {
    open(action: BrowserCheckoutAction, host: { container: unknown; onReturn: () => void }): Promise<void>;
}

export function supportsSubscriptions(provider: PaymentProvider): provider is SubscriptionPaymentProvider {
    const candidate = provider as Partial<SubscriptionPaymentProvider>;
    return typeof candidate.getSubscription === "function" &&
        typeof candidate.listRenewals === "function" && typeof candidate.cancelAtPeriodEnd === "function";
}

export interface PaymentView extends Money {
    paymentId: string;
    providerCode: string;
    mode: PaymentMode;
    status: PaymentStatus;
    externalRef: string | null;
    externalAttemptId: string | null;
}

export interface FulfillmentView {
    status: "pending" | "processing" | "succeeded" | "failed";
    attempts: number;
    error: string | null;
    receipt: string | null;
    fulfilledAt: string | null;
}

export interface OrderVerification extends Money {
    appKey: string;
    orderNo: string;
    buyer: Buyer;
    product: ProductSnapshot;
    status: OrderStatus;
    payment: PaymentView | null;
    fulfillment: FulfillmentView | null;
    createdAt: string;
    paidAt: string | null;
    kind: OrderKind;
    subscriptionId: string | null;
    period: BillingPeriodView | null;
    payments: PaymentView[];
    quote?: OrderQuote;
    verification?: "pending" | "confirmed" | "review";
    receiptEvidence?: ReceiptEvidence | null;
    extensions?: CommerceExtensions;
    refunds?: RefundView[];
}

export type CheckoutConfirmation = OrderVerification & { checkout?: CheckoutAction };

export interface BuyerOrderSummary extends Money {
    orderNo: string;
    name: string;
    status: OrderStatus;
    createdAt: string;
}

export interface BillingPeriodView {
    periodId: string;
    subscriptionId: string;
    orderNo: string;
    externalTransactionId: string;
    startsAt: string;
    endsAt: string;
    paidAt: string | null;
}

export type BuyerSubscriptionSummary = Pick<SubscriptionView,
    "subscriptionId" | "initialOrderNo" | "mode" | "status" | "nextChargeAt" | "cancelEffectiveAt" | "paidThrough"> & {
    product: Pick<Product, "name" | "productCode" | "purchaseType" | "billingInterval" | "subscriptionGroup">;
};

export interface SubscriptionView {
    subscriptionId: string;
    appKey: string;
    buyer: Buyer;
    initialOrderNo: string;
    product: ProductSnapshot;
    providerCode: string;
    mode: PaymentMode;
    connectionId: string;
    externalSubscriptionId: string;
    status: ProviderSubscription["status"];
    nextChargeAt: string | null;
    cancelEffectiveAt: string | null;
    paidThrough: string | null;
    periods: BillingPeriodView[];
}
