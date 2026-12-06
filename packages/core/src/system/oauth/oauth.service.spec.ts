import { Test, TestingModule } from "@nestjs/testing";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { createHash } from "node:crypto";
import { OAuthService, TOKEN_PROFILES } from "./oauth.service";
import { OAuthAdapter } from "./oauth.adapter";
import { AuthService } from "../auth/auth.service";
import { OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity } from "./oauth.entity";

describe("OAuthService", () => {
    let service: OAuthService;
    let adapter: OAuthAdapter;
    const auth = {
        validateUser: jest.fn(async ({ id }: { id: string }) => ({ id, credentialVersion: 1, mustChangePassword: false })),
    };

    beforeAll(async () => {
        const module: TestingModule = await Test.createTestingModule({
            imports: [
                JwtModule.register({ secret: "test-secret" }),
                ConfigModule.forRoot(),
                TypeOrmModule.forRoot({
                    type: "better-sqlite3",
                    database: ":memory:",
                    entities: [OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity],
                    synchronize: true,
                }),
                TypeOrmModule.forFeature([OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity]),
            ],
            providers: [OAuthService, OAuthAdapter, { provide: AuthService, useValue: auth }],
        }).compile();

        service = module.get<OAuthService>(OAuthService);
        adapter = module.get<OAuthAdapter>(OAuthAdapter);
    });

    beforeEach(() => {
        auth.validateUser.mockImplementation(async ({ id }: { id: string }) => ({ id, credentialVersion: 1, mustChangePassword: false }));
    });

    it("签发的 access token 带独立 type、MCP audience 和 grantId，且可校验", async () => {
        const tokens = await service.issueTokens({
            clientId: "test-client",
            userId: "user-1",
            credentialVersion: 1,
            scopes: ["platform:content:read"],
            grantId: "grant-profile",
        });

        const jwt = require("jsonwebtoken");
        const decoded = jwt.decode(tokens.access_token);
        expect(decoded.type).toBe(TOKEN_PROFILES.oauthAccess.type);
        expect(decoded.aud).toContain("/mcp");
        expect(decoded.grantId).toBe("grant-profile");
        await expect(service.verifyAccessToken(tokens.access_token)).resolves.toMatchObject({
            userId: "user-1",
            grantId: "grant-profile",
            scopes: ["platform:content:read"],
        });
    });

    it("授权码只能成功消费一次，重用被拒绝", async () => {
        const verifier = "correct-verifier-0123456789-0123456789-0123456789";
        const code = await service.createAuthorizationCode({
            clientId: "test-client",
            redirectUri: "http://127.0.0.1:3000/callback",
            userId: "user-1",
            credentialVersion: 1,
            scopes: ["platform:content:read"],
            codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
            codeChallengeMethod: "S256",
            grantId: "grant-replay",
        });

        await expect(service.exchangeCode({
            code,
            clientId: "test-client",
            redirectUri: "http://127.0.0.1:3000/callback",
            codeVerifier: verifier,
        })).resolves.toMatchObject({ token_type: "Bearer" });

        await expect(service.exchangeCode({
            code,
            clientId: "test-client",
            redirectUri: "http://127.0.0.1:3000/callback",
            codeVerifier: verifier,
        })).rejects.toThrow("invalid_grant");
        expect((await adapter.find(code))?.used).toBe(true);
    });

    it("credentialVersion 变化后旧 access token 失效", async () => {
        const tokens = await service.issueTokens({
            clientId: "test-client",
            userId: "user-2",
            credentialVersion: 1,
            scopes: ["platform:content:read"],
            grantId: "grant-revoked",
        });
        auth.validateUser.mockResolvedValue({ id: "user-2", credentialVersion: 2, mustChangePassword: false } as any);
        await expect(service.verifyAccessToken(tokens.access_token)).resolves.toBeNull();
    });
});
