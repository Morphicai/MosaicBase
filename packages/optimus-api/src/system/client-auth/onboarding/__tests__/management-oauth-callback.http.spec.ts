import { ConfigService } from "@nestjs/config";
import { BadRequestException, INestApplication, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import request from "supertest";
import { MemoryCacheService } from "@optimus/cache-contract";
import { AuthStateStoreService } from "../../auth-state-store.service";
import { AUTH_MODE_KEY } from "../../../../shared/decorators/auth-mode.decorator";
import { AuthMode } from "../../../../shared/enums/auth-mode.enum";
import { AuthOnboardingController, SupabaseManagementOAuthCallbackController } from "../auth-onboarding.controller";
import { SupabaseManagementOAuthService } from "../supabase-management-oauth.service";
import { AuthOnboardingService } from "../auth-onboarding.service";
import { AuthManagedDiscoveryService } from "../auth-managed-discovery.service";
import { ProviderSettingsService } from "../provider-settings.service";

describe("Management OAuth browser callback", () => {
    let app: INestApplication;
    let exchange: jest.Mock;
    beforeEach(async () => {
        const config: any = { get: (key: string) => ({ NODE_ENV: "development", AUTH_ADMIN_ORIGIN: "http://localhost:8082" } as any)[key] };
        exchange = jest.fn(async () => ({ accessToken: "upstream-access", refreshToken: "upstream-refresh" }));
        const adapter: any = { authorize: ({ state }: any) => ({ authorizationUrl: "https://api.supabase.com/v1/oauth/authorize?state=" + state }),
            exchangeCallback: exchange, listResources: async () => [{ key: "abcdefghijklmnopqrst", displayName: "Fixture", scope: {}, metadata: {} }] };
        const service = new SupabaseManagementOAuthService(config, new AuthStateStoreService(new MemoryCacheService()), {} as any, adapter, { findOne: async () => ({ id: "admin-1" }) } as any, { findOne: async () => null } as any);
        const module = await Test.createTestingModule({
            controllers: [AuthOnboardingController, SupabaseManagementOAuthCallbackController],
            providers: [{ provide: ConfigService, useValue: config }, { provide: SupabaseManagementOAuthService, useValue: service },
                { provide: AuthOnboardingService, useValue: {} }, { provide: AuthManagedDiscoveryService, useValue: {} }, { provide: ProviderSettingsService, useValue: {} }],
        }).compile();
        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.use(cookieParser());
        const reflector = new Reflector();
        app.useGlobalGuards({ canActivate(context) {
            const mode = reflector.getAllAndOverride(AUTH_MODE_KEY, [context.getHandler(), context.getClass()]);
            if (mode === AuthMode.ANONYMOUS) return true;
            const req = context.switchToHttp().getRequest();
            if (req.headers.authorization !== "Bearer fixture-admin") throw new UnauthorizedException();
            req.user = { id: "admin-1" }; return true;
        } });
        await app.init();
    });
    afterEach(async () => app.close());

    it("keeps start/project listing admin-only and accepts callback with the HttpOnly cookie", async () => {
        const browser = request.agent(app.getHttpServer());
        await browser.post("/api/auth/onboarding/oauth/supabase/start").expect(401);
        const start = await browser.post("/api/auth/onboarding/oauth/supabase/start").set("Authorization", "Bearer fixture-admin").expect(200);
        expect(start.headers["set-cookie"][0]).toContain("HttpOnly");
        expect(start.headers["set-cookie"][0]).toContain("SameSite=Lax");
        expect(start.headers["set-cookie"][0]).toContain("Path=/api/auth/onboarding/oauth/supabase");
        const callback = await browser.get("/api/auth/onboarding/oauth/supabase/callback").query({ state: start.body.data.flowId, code: "provider-code" }).expect(302);
        expect(callback.headers.location).toMatch(/^http:\/\/localhost:8082\/#\/auth-console\?supabase_oauth_flow=/);
        expect(callback.headers.location).not.toMatch(/upstream-access|upstream-refresh|provider-code/);
        expect(callback.headers["cache-control"]).toBe("no-store");
        const flowId = callback.headers.location.split("supabase_oauth_flow=")[1];
        await browser.get("/api/auth/onboarding/oauth/supabase/projects").query({ flowId }).expect(401);
        const list = await browser.get("/api/auth/onboarding/oauth/supabase/projects").query({ flowId }).set("Authorization", "Bearer fixture-admin").expect(200);
        expect(list.body.data.projects).toHaveLength(1);
        const replay = await browser.get("/api/auth/onboarding/oauth/supabase/callback").query({ state: start.body.data.flowId, code: "provider-code" }).expect(302);
        expect(replay.headers.location).toContain("supabase_oauth_error=oauth_state_invalid");
        expect(exchange).toHaveBeenCalledTimes(1);
    });

    it("returns safe callback failure stages while excluding arbitrary upstream messages", async () => {
        for (const [message, reason] of [["Supabase OAuth token exchange failed", "oauth_token_exchange_failed"],
            ["Supabase project list request failed", "oauth_project_list_failed"], ["raw-provider-secret", "oauth_failed"]]) {
            const browser = request.agent(app.getHttpServer());
            const start = await browser.post("/api/auth/onboarding/oauth/supabase/start").set("Authorization", "Bearer fixture-admin").expect(200);
            exchange.mockRejectedValueOnce(new BadRequestException(message));
            const callback = await browser.get("/api/auth/onboarding/oauth/supabase/callback").query({ state: start.body.data.flowId, code: "provider-code" }).expect(302);
            expect(callback.headers.location).toContain("supabase_oauth_error=" + reason);
            expect(callback.headers.location).not.toMatch(/provider-code|raw-provider-secret|upstream-access/);
        }
    });
});
