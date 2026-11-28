export class CreateTokenDto {
    accessToken: string;
    session: { purpose: "normal" | "password-change"; expiresAt: number };
}
