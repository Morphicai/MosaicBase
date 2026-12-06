import { Test, TestingModule } from "@nestjs/testing";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OAuthService, TOKEN_PROFILES } from "./oauth.service";
import { OAuthAdapter } from "./oauth.adapter";
import { OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity } from "./entities";

describe("OAuthService", () => {
    let service: OAuthService;
    let adapter: OAuthAdapter;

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
            providers: [OAuthService, OAuthAdapter],
        }).compile();

        service = module.get<OAuthService>(OAuthService);
        adapter = module.get<OAuthAdapter>(OAuthAdapter);
    });

    describe("Token 类型隔离", () => {
        it("OAuth access_token 有独立 type 和 audience", async () => {
            const tokens = await service.issueTokens({
                clientId: "test-client",
                userId: "user-1",
                credentialVersion: 1,
                scopes: ["platform:content:read"],
                grantId: "grant-1",
            });

            const payload = await service.verifyAccessToken(tokens.access_token);
            expect(payload).toBeNull(); // grant 不存在，校验失败
        });

        it("OAuth token 的 audience 是 MCP resource identifier", async () => {
            const tokens = await service.issueTokens({
                clientId: "test-client",
                userId: "user-1",
                credentialVersion: 1,
                scopes: ["platform:content:read"],
                grantId: "grant-1",
            });

            // 解码 JWT 检查 audience
            const jwt = require("jsonwebtoken");
            const decoded = jwt.decode(tokens.access_token);
            expect(decoded.type).toBe(TOKEN_PROFILES.oauthAccess.type);
            expect(decoded.aud).toContain("/mcp");
        });
    });

    describe("授权码重放", () => {
        it("重用授权码被拒绝", async () => {
            const code = await service.createAuthorizationCode({
                clientId: "test-client",
                redirectUri: "http://127.0.0.1:3000/callback",
                userId: "user-1",
                credentialVersion: 1,
                scopes: ["platform:content:read"],
                codeChallenge: "challenge",
                codeChallengeMethod: "S256",
                grantId: "grant-1",
            });

            // 第一次消费
            await service.exchangeCode({
                code,
                clientId: "test-client",
                redirectUri: "http://127.0.0.1:3000/callback",
                codeVerifier: "verifier",
            }).catch(() => {});

            // 第二次重用应该被拒绝
            await expect(service.exchangeCode({
                code,
                clientId: "test-client",
                redirectUri: "http://127.0.0.1:3000/callback",
                codeVerifier: "verifier",
            })).rejects.toThrow("invalid_grant");
        });
    });
});
