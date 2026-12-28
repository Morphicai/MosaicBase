import { IsIn, IsInt, IsOptional, IsUUID, Matches, Min } from "class-validator";
import type { CheckoutKind, CheckoutPayPreference } from "@mosaic-base/commerce-contract";
import { CreateQuoteDto } from "./commerce.dto";

export class CreateV2CheckoutDto {
    @IsIn(["product", "draft", "order"])
    kind: CheckoutKind;

    @IsOptional()
    @Matches(/^[A-Z0-9][A-Z0-9_-]{0,79}$/i)
    productCode?: string;

    @IsOptional()
    @Matches(/^[A-Za-z0-9._:-]{1,128}$/)
    requestId?: string;

    @IsOptional()
    @IsUUID("4")
    quoteId?: string;

    @IsOptional()
    @IsUUID("4")
    orderNo?: string;
}

export class V2CheckoutQuoteDto extends CreateQuoteDto {
    @IsInt()
    @Min(1)
    expectedRevision: number;
}

export class V2CheckoutConfirmDto {
    @IsInt()
    @Min(1)
    expectedRevision: number;

    @IsUUID("4")
    quoteId: string;
}

export class V2CheckoutHandoffDto {
    @IsInt()
    @Min(1)
    expectedRevision: number;
}

export class V2CheckoutPayDto {
    @IsInt()
    @Min(1)
    expectedRevision: number;

    @IsOptional()
    @IsUUID("4")
    retryOf?: string;

    @IsOptional()
    @IsIn(["auto", "hosted"])
    preference?: CheckoutPayPreference;
}

export class V2CheckoutFinishDto {
    @IsInt()
    @Min(1)
    expectedRevision: number;

    @IsUUID("4")
    paymentId: string;
}
