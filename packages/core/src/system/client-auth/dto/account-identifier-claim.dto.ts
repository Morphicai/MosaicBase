import { IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { ContactIdentifierKind } from "../contact-verification.sender";

export class BeginAccountIdentifierClaimDto {
    @IsIn(["email", "phone"])
    kind: ContactIdentifierKind;

    @IsString()
    @MaxLength(191)
    value: string;
}

export class ConfirmAccountIdentifierClaimDto {
    @IsString()
    @Matches(/^[0-9]{8}$/)
    code: string;

    @IsOptional()
    @IsString()
    @Matches(/^[0-9]+$/)
    replaceIdentifierId?: string;
}
