import { ConflictException } from "@nestjs/common";

export class CategoryReferencesConflict extends ConflictException {
    constructor(readonly categoryKey: string, readonly productCodes: string[]) {
        super("Product category still has references");
    }
}
