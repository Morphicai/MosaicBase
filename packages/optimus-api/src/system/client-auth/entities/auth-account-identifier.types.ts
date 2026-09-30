/** Kept outside *.entity.ts so TypeORM's glob loader sees entity constructors only. */
export enum AuthAccountIdentifierKind {
    USERNAME = "username",
    EMAIL = "email",
    PHONE = "phone",
}
