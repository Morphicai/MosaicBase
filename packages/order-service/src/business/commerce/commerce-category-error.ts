import { BadRequestException, ConflictException } from "@nestjs/common";

export class CategoryReferencesConflict extends ConflictException {
    constructor(readonly categoryKey: string, readonly productCodes: string[]) {
        super("Product category still has references");
    }
}

export class ProductFieldValidationError extends BadRequestException {
    constructor(message: string, readonly field: string, readonly locale?: string) {
        super({ message, field, ...(locale && { locale }) });
    }
}
