import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, IsUrl, IsUUID, Length, Matches, Max, Min, ValidateNested } from "class-validator";
import { Type } from "class-transformer";
import { BILLING_INTERVAL_MONTHS, type BillingInterval, type PaymentMode, type CommerceExtensions, type PriceSource, type ProductText, type ChannelPricing } from "@mosaic-base/commerce-contract";

export class SubscriptionGroupQueryDto {
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) categoryKey?: string;
    @IsOptional() @Matches(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/) locale?: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) subscriptionGroup?: string;
}

export class BuyerProductsQueryDto extends SubscriptionGroupQueryDto {
    @IsOptional() @IsIn(["summary"]) view?: "summary";
    @IsOptional() @Matches(/^[A-Z0-9][A-Z0-9_-]{0,79}$/i) productCode?: string;
}

export class AdminProductsQueryDto extends SubscriptionGroupQueryDto {
    @IsOptional() @IsIn(["draft", "active", "inactive", "archived"])
    status?: "draft" | "active" | "inactive" | "archived";
}

export class BusinessSubscriptionsQueryDto extends SubscriptionGroupQueryDto {
    @IsString() @Length(1, 100) realmKey: string;
    @IsString() @Length(1, 128) userId: string;
}

export class ReportFulfillmentDto {
    @IsString() @Length(1, 80) @Matches(/\S/) receipt: string;
}

export class ProductExtensionsDto {
    @IsObject() extensions: CommerceExtensions;
}

export class SaveSubscriptionGroupDto {
    @IsString() @Length(1, 160) @Matches(/\S/) name: string;
}

export class CategoryFieldDto {
    @Matches(/^[a-z][a-zA-Z0-9_]{0,59}$/) key: string;
    @IsIn(["text", "number", "boolean", "richText", "gallery"]) type: "text" | "number" | "boolean" | "richText" | "gallery";
    @IsString() @Length(1, 160) label: string;
    @IsBoolean() localized: boolean;
    @IsBoolean() required: boolean;
    @IsBoolean() public: boolean;
}

export class SaveProductCategoryDto {
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,79}$/) defaultTypeKey?: string | null;
    @IsString() @Length(1, 160) @Matches(/\S/) name: string;
    @IsInt() @Min(0) @Max(9999) sortOrder: number;
    @IsInt() @Min(0) expectedRevision: number;
    @IsArray() @ArrayMaxSize(40) @ArrayUnique((field: CategoryFieldDto) => field?.key)
    @ValidateNested({ each: true }) @Type(() => CategoryFieldDto) fields: CategoryFieldDto[];
}

export class SaveProductTypeDto {
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,79}$/) defaultDeliveryService?: string | null;
    @IsString() @Length(1, 160) @Matches(/\S/) name: string;
    @IsInt() @Min(0) expectedRevision: number;
    @IsBoolean() subscriptions: boolean;
    @IsArray() @ArrayMaxSize(40) @ArrayUnique((field: CategoryFieldDto) => field?.key)
    @ValidateNested({ each: true }) @Type(() => CategoryFieldDto) fields: CategoryFieldDto[];
}

export class CreateProductDto {
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,79}$/) typeKey?: string;
    @IsOptional() @IsInt() @Min(1) typeRevision?: number;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) categoryKey?: string | null;
    @IsOptional() @IsInt() @Min(1) categoryRevision?: number;
    @IsOptional() @IsObject() presentation?: import("./commerce.entity").ProductPresentation;
    @IsOptional() @IsObject() translations?: Record<string, ProductText>;
    @Matches(/^[A-Z0-9][A-Z0-9_-]{0,79}$/i) productCode: string;
    @IsString() @Length(1, 160) name: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) fulfillmentKey?: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,79}$/) fulfillmentServiceKey?: string;
    @IsOptional() @IsIn(["active", "inactive"]) status?: "active" | "inactive";
    @IsOptional() @IsIn(["one_time", "subscription"]) purchaseType?: "one_time" | "subscription";
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) subscriptionGroup?: string;
    @IsOptional() @IsIn(Object.keys(BILLING_INTERVAL_MONTHS)) billingInterval?: BillingInterval;
}

export class UpdateProductDto {
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,79}$/) typeKey?: string;
    @IsOptional() @IsInt() @Min(1) typeRevision?: number;
    @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
    @IsOptional() @Matches(/^[0-9a-f]{64}$/) expectedSalesPlanRevision?: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) categoryKey?: string | null;
    @IsOptional() @IsInt() @Min(1) categoryRevision?: number;
    @IsOptional() @IsObject() presentation?: import("./commerce.entity").ProductPresentation;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) subscriptionGroup?: string | null;
    @IsOptional() @IsObject() translations?: Record<string, ProductText>;
    @IsOptional() @IsString() @Length(1, 160) name?: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,59}$/) fulfillmentKey?: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,79}$/) fulfillmentServiceKey?: string;
    @IsOptional() @IsIn(["active", "inactive", "archived"]) status?: "active" | "inactive" | "archived";
}

export class CreateOrderDto {
    @IsUUID("4") quoteId: string;
    @Matches(/^[A-Za-z0-9._:-]{1,128}$/) requestId: string;
}

export class BillingContactDto {
    @IsEmail() @Length(1, 254) email: string;
    @Matches(/^[A-Z]{2}$/) countryCode: string;
    @IsOptional() @Matches(/^[A-Za-z0-9 -]{1,24}$/) postalCode?: string;
}

export class ProviderCapabilityDto {
    @Matches(/^[a-z][a-z0-9-]{0,49}$/) serviceKey: string;
    @Matches(/^[a-z][a-z0-9-]{0,49}$/) scope: string;
    @Matches(/^app\.[a-z][a-z0-9-]{0,49}\.[a-z][a-z0-9.-]{0,79}$/) capabilityId: string;
    @IsInt() @Min(1) @Max(255) contractMajor: number;
}

export class CreateQuoteDto {
    @IsOptional() @Matches(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/) locale?: string;
    @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
    @IsOptional() @Matches(/^[a-zA-Z0-9_-]{1,64}$/) priceOptionId?: string;
    @IsUUID("4") bindingId: string;
    @IsOptional() @ValidateNested() @Type(() => BillingContactDto) billing?: BillingContactDto;
    @IsOptional() @IsBoolean() demoBilling?: boolean;
}

export class PrepareTransactionDto {
    @IsOptional() @IsBoolean() handoff?: boolean;
    @IsOptional() @Matches(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/) locale?: string;
    @IsOptional() @IsString() @Length(1, 1000) description?: string;
    @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
    @Matches(/^[A-Za-z0-9._:-]{1,128}$/) requestId: string;
    @IsString() @Length(1, 128) @Matches(/\S/) userId: string;
    @Matches(/^[a-z0-9][a-z0-9:-]{0,79}$/) connectionId: string;
    @Matches(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/) productCode: string;
    @IsString() @Length(1, 160) @Matches(/\S/) name: string;
    @IsObject() pricing: ChannelPricing;
    @IsOptional() @ValidateNested() @Type(() => BillingContactDto) billing?: BillingContactDto;
    @IsOptional() @IsObject() productExtensions?: CommerceExtensions;
    @IsOptional() @IsObject() orderExtensions?: CommerceExtensions;
}

export class ExecutionOriginDto {
    @IsUrl({ protocols: ["https"], require_protocol: true }) @Length(1, 255) origin: string;
    @IsOptional() @IsString() @Length(1, 255) recoveryPath?: string | null;
}

export class CreateConnectionDto {
    @Matches(/^[a-z0-9][a-z0-9:-]{0,79}$/) connectionId: string;
    @Matches(/^[a-z][a-z0-9-]{0,49}$/) providerCode: string;
    @IsIn(["mock", "sandbox", "live"]) mode: PaymentMode;
    @IsString() @Length(1, 128) accountLabel: string;
    @IsOptional() @Matches(/^[A-Za-z0-9._:-]{1,96}$/) accountId?: string;
    @IsOptional() @ValidateNested() @Type(() => ProviderCapabilityDto) capability?: ProviderCapabilityDto;
    @IsOptional() @IsUrl({ protocols: ["https"], require_protocol: true }) @Length(1, 255) checkoutOrigin?: string;
    @IsOptional() @IsArray() @ArrayMaxSize(16) @ValidateNested({ each: true }) @Type(() => ExecutionOriginDto)
    executionOrigins?: ExecutionOriginDto[];
    @IsBoolean() salesEnabled: boolean;
}

export class UpdateConnectionDto {
    @IsBoolean() salesEnabled: boolean;
}

export class UpdateConnectionExecutionOriginsDto {
    @IsArray() @ArrayMaxSize(16) @ValidateNested({ each: true }) @Type(() => ExecutionOriginDto)
    executionOrigins: ExecutionOriginDto[];
    @IsOptional() @IsInt() @Min(0) expectedSalesRevision?: number;
}

export class ChannelOptionInputDto {
    @IsOptional() @IsIn(Object.keys(BILLING_INTERVAL_MONTHS)) billingInterval?: BillingInterval;
    @Matches(/^[a-zA-Z0-9_-]{1,64}$/) priceOptionId: string;
    @IsIn(["mosaic", "provider"]) source: PriceSource;
    @IsOptional() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) amountMinor?: number;
    @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
    @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,192}$/) externalProductId?: string;
    @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,192}$/) externalPriceId?: string;
}

export class ChannelBindingDto {
    @IsOptional() @IsIn(Object.keys(BILLING_INTERVAL_MONTHS)) billingInterval?: BillingInterval;
    @Matches(/^[a-z0-9][a-z0-9:-]{0,79}$/) connectionId: string;
    @IsBoolean() enabled: boolean;
    @IsOptional() @IsIn(["mosaic", "provider"]) source?: PriceSource;
    @IsOptional() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) amountMinor?: number;
    @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
    @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,192}$/) externalProductId?: string;
    @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,192}$/) externalPriceId?: string;
    @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30)
    @ValidateNested({ each: true }) @Type(() => ChannelOptionInputDto) priceOptions?: ChannelOptionInputDto[];
}

export class PayOrderDto {
    @IsOptional() @IsUUID("4") retryOf?: string;
}

export class CreateRefundDto {
    @IsUUID("4") requestId: string;
    @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) amountMinor: number;
    @IsString() @Length(1, 160) @Matches(/\S/) reason: string;
}

export class SubscriptionActionDto {}

export class OrdersPageQueryDto {
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
    @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,300}$/) cursor?: string;
}

export class AdminOrdersQueryDto extends OrdersPageQueryDto {
    @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
    @IsOptional() @IsUUID("4") orderNo?: string;
    @IsOptional() @Matches(/^\d{4}-\d\d-\d\d$/) from?: string;
    @IsOptional() @Matches(/^\d{4}-\d\d-\d\d$/) through?: string;
    @IsOptional() @IsIn(["pending", "paid"]) status?: "pending" | "paid";
    @IsOptional() @IsIn(["mock", "sandbox", "live"]) mode?: PaymentMode;
    @IsOptional() @Matches(/^[a-z0-9][a-z0-9:-]{0,79}$/) connectionId?: string;
}

export class AdminRecoveryQueryDto {
    @IsIn(["payment", "refund"]) kind: "payment" | "refund";
    @IsOptional() @IsIn(["mock", "sandbox", "live"]) mode?: PaymentMode;
    @IsOptional() @Matches(/^[a-z0-9][a-z0-9:-]{0,79}$/) connectionId?: string;
    @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5256000) minAgeMinutes?: number;
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}

export class AdminCancelSubscriptionDto {
    @IsString() @Length(1, 160) @Matches(/\S/) reason: string;
}

export class SaveCommerceAppDto {
    @IsInt() @Min(0) expectedRevision: number;
    @Matches(/^[a-z][a-z0-9-]{0,63}$/) applicationKey: string;
    @Matches(/^[a-z][a-z0-9-]{0,63}$/) realmKey: string;
    @Matches(/^https?:\/\/[a-zA-Z0-9.:-]+$/) @Length(1, 255) publicOrigin: string;
    @IsOptional() @Matches(/^[a-z][a-z0-9-]{0,49}$/) shopScope?: string | null;
    @IsOptional() @Matches(/^\/[a-z][a-z0-9-]{0,49}$/) shopPath?: string | null;
    @IsOptional() @Matches(/^\/[a-z][a-z0-9-]{0,49}$/) checkoutPath?: string | null;
    @IsOptional() @IsString() @Length(1, 255) checkoutReturnPath?: string | null;
    @IsArray() @ArrayMaxSize(100) @ArrayUnique() @Matches(/^\d{1,128}$/, { each: true }) adminIds: string[];
    @IsArray() @ArrayMaxSize(100) @ArrayUnique() @Matches(/^[a-z][a-z0-9-]{0,49}$/, { each: true }) serviceKeys: string[];
    @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ArrayUnique()
    @Matches(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/, { each: true }) locales: string[];
    @IsString() @Length(2, 35) defaultLocale: string;
    @IsArray() @ArrayMaxSize(30) @ArrayUnique() @Matches(/^[A-Z]{3}$/, { each: true }) currencies: string[];
    @Matches(/^[A-Z]{3}$/) defaultCurrency: string;
    @IsBoolean() salesEnabled: boolean;
    @IsOptional() @IsBoolean() legacyOneTimeEnabled?: boolean;
}

export class ProductCheckoutDto {
    @Matches(/^[A-Za-z0-9._:-]{1,128}$/) requestId: string;
    @Matches(/^[A-Z0-9][A-Z0-9_-]{0,79}$/i) productCode: string;
}

export class DraftCheckoutDto {
    @IsUUID("4") quoteId: string;
}

export class CheckoutPaymentDto {
    @IsUUID("4") paymentId: string;
}
