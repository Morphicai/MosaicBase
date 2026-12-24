import { BadRequestException, Controller, ForbiddenException, Get, NotFoundException, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import type { Request, Response } from "express";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AllowNoPerm } from "../../shared/decorators/auth.decorators";
import { CommerceAccess, CommerceRequest } from "./commerce.access";
import { CommerceOrderService } from "./commerce-order.service";
import { CommerceSubscriptionService } from "./commerce-subscription.service";

const workspaceDirectory = join(process.cwd(), "dist/admin-workspace");
const workspaceBase = "http://workspace.invalid/admin/";
const workspacePermissions = new Map([
    ["/", "order-service:order:read"],
    ["/order", "order-service:order:read"],
    ["/product", "order-service:product:read"],
    ["/connection", "order-service:provider:read"],
    ["/settings", "order-service:application:write"],
]);

async function readManifest() {
    try {
        return JSON.parse(await readFile(join(workspaceDirectory, "manifest.json"), "utf8"));
    } catch {
        throw new ServiceUnavailableException("Order workspace is unavailable");
    }
}

@Controller("admin/_esmapp")
export class CommerceAdminWorkspaceController {
    constructor(
        private readonly access: CommerceAccess,
        private readonly orders: CommerceOrderService,
        private readonly subscriptions: CommerceSubscriptionService,
    ) {}

    @Get("fragment")
    @AllowNoPerm()
    async fragment(@Req() request: Request & CommerceRequest, @Res() response: Response) {
        const manifest = await readManifest();
        const { createApp } = await import("@norejs/esmapp/app");
        const url = new URL(request.originalUrl, workspaceBase);
        const app = createApp({
            manifest,
            base: workspaceBase,
            readAsset: async () => null,
            authorize: () => ({ subjectId: String(request.user!.id), claims: {} }),
            render: async ({ target, identifierPrefix }) => {
                const permission = workspacePermissions.get(target.address.pathname);
                if (!permission) return { kind: "not-found" };
                const perms = request.user!.perms ?? [];
                if (!perms.some(code => matches(code, permission))) throw new ForbiddenException("Commerce workspace access denied");
                const selection = new URLSearchParams(target.address.search);
                const apps = await this.access.adminApplications(request);
                const orderNo = permission === "order-service:order:read" ? selection.get("order") || null : null;
                if (orderNo && !/^[a-f0-9-]{36}$/i.test(orderNo)) throw new BadRequestException("Invalid order number");
                const settings = target.address.pathname === "/settings";
                let appKey = settings ? null : selection.get("app");
                let detail: Awaited<ReturnType<CommerceOrderService["adminDetail"]>> | undefined;
                if (!appKey && orderNo) {
                    for (const candidate of apps) {
                        await this.access.admin(candidate, request);
                        try {
                            detail = await this.orders.adminDetail(candidate, orderNo);
                            appKey = candidate;
                            break;
                        } catch (error) {
                            if (!(error instanceof NotFoundException)) throw error;
                        }
                    }
                    if (!appKey) return { kind: "not-found" };
                }
                appKey ||= apps[0] ?? null;
                if (!settings) {
                    if (!appKey) throw new NotFoundException("No authorized Commerce application");
                    await this.access.admin(appKey, request);
                }
                if (appKey && orderNo && !detail) {
                    try {
                        detail = await this.orders.adminDetail(appKey, orderNo);
                    } catch (error) {
                        if (!(error instanceof NotFoundException)) throw error;
                    }
                }
                const locale = request.headers["accept-language"]?.startsWith("zh") ? "zh-CN" : "en-US";
                const loading = locale.startsWith("zh") ? "正在读取应用" : "Loading applications";
                let html = `<div class="center" role="status">${loading}</div>`;
                if (detail) {
                    const { renderFulfillmentSummary } = await import(join(workspaceDirectory, "server/render.mjs"));
                    html = renderFulfillmentSummary(detail, locale);
                }
                return {
                    kind: "rendered",
                    html,
                    snapshot: {
                        locale, theme: request.headers["x-mosaic-theme"] === "dark" ? "dark" : "light",
                        appKey, commerceSelection: { app: appKey, order: orderNo },
                        apps,
                        perms,
                    },
                };
            },
        });
        const fragment = await app.fetch(new globalThis.Request(url));
        response.status(fragment.status).set(Object.fromEntries(fragment.headers)).send(await fragment.text());
    }
}
