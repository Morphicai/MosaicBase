import { Body, Controller, Delete, ForbiddenException, Get, Header, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import type { Response } from "express";
import { join } from "node:path";
import { AllowAnonymous, AllowNoPerm, ClientUserAuth, Perm, RequireGrant, ServiceAuth } from "../../shared/decorators/auth.decorators";
import { ResultData } from "../../shared/utils/result";
import type { StorefrontHandoffPlan } from "./commerce.entity";
import { CommerceAccess, CommerceRequest, siteConnections } from "./commerce.access";
import { CommerceCheckoutService } from "./commerce-checkout.service";
import { CheckoutPaymentDto, DraftCheckoutDto, ProductCheckoutDto } from "./commerce.dto";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { AdminCancelSubscriptionDto, AdminOrdersQueryDto, AdminRecoveryQueryDto, BusinessSubscriptionsQueryDto, ChannelBindingDto, CreateConnectionDto, CreateOrderDto, CreateProductDto, CreateQuoteDto, CreateRefundDto, PayOrderDto,
    OrdersPageQueryDto, PrepareTransactionDto, SaveCommerceAppDto, SaveProductCategoryDto, SaveProductTypeDto, SaveSubscriptionGroupDto, ProductExtensionsDto, ReportFulfillmentDto, SubscriptionActionDto, AdminProductsQueryDto, BuyerProductsQueryDto, SubscriptionGroupQueryDto, UpdateConnectionDto, UpdateConnectionExecutionOriginsDto, UpdateProductDto } from "./commerce.dto";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { CommerceDeliveryService } from "./commerce-delivery.service";
import { CommerceNotifications } from "./commerce-notifications";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceRefundsService } from "./commerce-refunds.service";
import { CommerceRecoveryService } from "./commerce-recovery.service";
import { CommerceSubscriptionService } from "./commerce-subscription.service";

type ConnectionSalesCheck = Awaited<ReturnType<CommerceChannelsService["checkConnection"]>>;

function salesCheckView({ checkedAt, passed, version, checks }: ConnectionSalesCheck) {
    return { checkedAt, passed, version, checks };
}

function providerConnectionView<T extends { salesCheck?: ConnectionSalesCheck | null }>(connection: T) {
    return { ...connection, salesCheck: connection.salesCheck && salesCheckView(connection.salesCheck) };
}

@Controller("public/v1/apps/:appKey")
export class CommerceBuyerController {
    constructor(private readonly access: CommerceAccess, private readonly catalog: CommerceCatalogService,
        private readonly orders: CommerceOrderService, private readonly payments: CommercePaymentService,
        private readonly subscriptions: CommerceSubscriptionService, private readonly channels: CommerceChannelsService,
        private readonly checkouts: CommerceCheckoutService) {}

    @Get("products")
    @AllowAnonymous("external")
    @Header("Cache-Control", "no-store")
    async products(@Param("appKey") appKey: string, @Query() query: BuyerProductsQueryDto, @Res({ passthrough: true }) response: Response) {
        const site = response.locals.commerceSite;
        if (site && site.appKey !== appKey) throw new ForbiddenException("Product outside site grant");
        await this.access.application(appKey);
        return ResultData.ok({ items: await this.catalog.list(appKey, true, query.subscriptionGroup, query.locale, undefined, query.categoryKey, query.view === "summary", query.productCode, siteConnections(site)) });
    }

    @Get("product-categories")
    @AllowAnonymous("external")
    @Header("Cache-Control", "no-store")
    async productCategories(@Param("appKey") appKey: string) {
        await this.access.application(appKey);
        return ResultData.ok({ items: await this.catalog.listPublicCategories(appKey) });
    }

    @Get("subscription-groups")
    @AllowAnonymous("external")
    @Header("Cache-Control", "no-store")
    async groups(@Param("appKey") appKey: string) {
        await this.access.application(appKey);
        return ResultData.ok({ items: await this.catalog.listGroups(appKey, true) });
    }

    @Get("shop")
    @AllowAnonymous("external")
    async shop(@Param("appKey") appKey: string, @Res() response: Response) {
        await this.access.application(appKey);
        response.setHeader("Cache-Control", "no-store");
        response.sendFile(join(process.cwd(), "public/storefront/index.html"));
    }

    @Get("storefront.js")
    @AllowAnonymous("external")
    async storefront(@Param("appKey") appKey: string, @Res() response: Response) {
        await this.access.application(appKey);
        response.sendFile(join(process.cwd(), "dist/storefront.js"));
    }

    @Get("transactions/:quoteId")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async transactionDraft(@Param("appKey") appKey: string, @Param("quoteId") quoteId: string, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.orders.transactionDraft(appKey, quoteId, await this.access.buyer(appKey, request)));
    }

    @Post("orders")
    @ClientUserAuth()
    async create(@Param("appKey") appKey: string, @Body() input: CreateOrderDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.orders.create(appKey, await this.access.buyer(appKey, request), input, siteConnections(request.siteContext),
            undefined, { site: request.siteContext, origin: request.siteContext?.origin ?? request.get("origin"), legacyEndpoint: true }));
    }

    @Get("orders")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async buyerOrders(@Param("appKey") appKey: string, @Query() query: OrdersPageQueryDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.orders.listForBuyer(appKey, await this.access.buyer(appKey, request), query));
    }

    @Post("products/:code/quotes")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async quote(@Param("appKey") appKey: string, @Param("code") code: string, @Body() input: CreateQuoteDto,
        @Req() request: CommerceRequest) {
        return ResultData.ok(await this.channels.createQuote(appKey, code, await this.access.buyer(appKey, request), input, siteConnections(request.siteContext), undefined, true));
    }

    @Get("orders/:orderNo")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async order(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.orders.get(appKey, orderNo, await this.access.buyer(appKey, request)));
    }

    @Post("checkouts")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async checkoutLink(@Param("appKey") appKey: string, @Body() input: ProductCheckoutDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.product(appKey, request, input));
    }

    @Post("orders/:orderNo/pay")
    @ClientUserAuth()
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async pay(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Body() input: PayOrderDto,
        @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.pay(appKey, orderNo, request, input?.retryOf));
    }

    @Post("orders/:orderNo/payments/:paymentId/checkout")
    @ClientUserAuth()
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async completeCheckout(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Param("paymentId") paymentId: string,
        @Body() _input: SubscriptionActionDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.payments.checkout(appKey, orderNo, paymentId, await this.access.buyer(appKey, request),
            false, undefined, siteConnections(request.siteContext)));
    }

    @Post("orders/:orderNo/payments/:paymentId/paddle-checkout")
    @ClientUserAuth()
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async paddleCheckout(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Param("paymentId") paymentId: string,
        @Req() request: CommerceRequest) {
        const buyer = await this.access.buyer(appKey, request);
        const app = await this.access.application(appKey);
        return ResultData.ok(await this.payments.paddleCheckout(appKey, orderNo, paymentId, buyer, request.siteContext,
            request.siteContext ? undefined : () => this.access.assertPaddlePrimaryShop(app, orderNo)));
    }

    @Post("orders/:orderNo/payments/:paymentId/checkout/cancel")
    @ClientUserAuth()
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async closeCheckout(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Param("paymentId") paymentId: string,
        @Body() _input: SubscriptionActionDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.payments.checkout(appKey, orderNo, paymentId, await this.access.buyer(appKey, request),
            true, undefined, siteConnections(request.siteContext)));
    }

    @Get("subscriptions")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async listSubscriptions(@Param("appKey") appKey: string, @Query() query: SubscriptionGroupQueryDto, @Req() request: CommerceRequest) {
        return ResultData.ok({ items: await this.subscriptions.list(appKey, await this.access.buyer(appKey, request), query.subscriptionGroup) });
    }

    @Get("subscriptions/:subscriptionId")
    @ClientUserAuth()
    @Header("Cache-Control", "private, no-store")
    async subscription(@Param("appKey") appKey: string, @Param("subscriptionId") subscriptionId: string, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.subscriptions.get(appKey, subscriptionId, await this.access.buyer(appKey, request)));
    }

    @Post("subscriptions/:subscriptionId/cancel")
    @ClientUserAuth()
    @HttpCode(200)
    async cancel(@Param("appKey") appKey: string, @Param("subscriptionId") subscriptionId: string,
        @Body() _input: SubscriptionActionDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.subscriptions.cancel(appKey, subscriptionId, await this.access.buyer(appKey, request)));
    }
}

@Controller("admin/v1")
export class CommerceAdminController {
    constructor(private readonly access: CommerceAccess, private readonly catalog: CommerceCatalogService,
        private readonly orders: CommerceOrderService, private readonly fulfillment: CommerceFulfillmentService,
        private readonly subscriptions: CommerceSubscriptionService, private readonly channels: CommerceChannelsService,
        private readonly refunds: CommerceRefundsService,
        private readonly payments: CommercePaymentService, private readonly notifications: CommerceNotifications,
        private readonly recovery: CommerceRecoveryService) {}

    @Get("apps")
    @AllowNoPerm()
    async applications(@Req() request: CommerceRequest) {
        const read = ["product", "order", "provider"].some(resource => request.user?.perms?.some(
            held => matches(held, `order-service:${resource}:read`)));
        if (!read && !request.user?.perms?.some(held => matches(held, "order-service:application:write"))) {
            throw new ForbiddenException("Commerce read permission required");
        }
        return ResultData.ok({ items: await this.access.adminApplications(request) });
    }

    @Get("app-settings")
    @Perm("order-service:application:write")
    async settings() {
        return ResultData.ok({ items: await this.access.configurations() });
    }

    @Get("storefront-handoff")
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async storefrontHandoff(@Query("origin") origin: string, @Query("path") path: string, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.previewStorefrontHandoff(origin, path, request));
    }

    @Post("storefront-handoff/preview")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async previewHandoff(@Body() input: Partial<StorefrontHandoffPlan>, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.planStorefrontHandoff(input, request, false));
    }

    @Post("storefront-handoff/prepare")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async prepareHandoff(@Body() input: Partial<StorefrontHandoffPlan> & { inventoryFingerprint?: string }, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.planStorefrontHandoff(input, request, true));
    }

    @Get("storefront-handoff/operation")
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async handoffOperation(@Req() request: CommerceRequest) {
        return ResultData.ok({ operation: await this.access.storefrontHandoffOperation(request) });
    }

    @Post("storefront-handoff/execute")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async executeHandoff(@Body("operationId") operationId: string, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.finishStorefrontHandoff(operationId, "execute", request));
    }

    @Post("storefront-handoff/cancel")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async cancelHandoff(@Body("operationId") operationId: string, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.finishStorefrontHandoff(operationId, "cancel", request));
    }

    @Post("storefront-handoff/confirm")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @Perm("order-service:application:write")
    async confirmHandoff(@Body("operationId") operationId: string, @Body("verificationFingerprint") fingerprint: string,
        @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.finishStorefrontHandoff(operationId, "confirm", request, fingerprint));
    }

    @Put("app-settings/:appKey")
    @Perm("order-service:application:write")
    async configure(@Param("appKey") appKey: string, @Body() input: SaveCommerceAppDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.access.saveConfiguration(appKey, input, String(request.user!.id)));
    }

    @Get("apps/:appKey/market-settings")
    @Perm("order-service:product:read")
    async markets(@Param("appKey") appKey: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        const { locales, currencies, defaultLocale, defaultCurrency } = await this.access.application(appKey);
        return ResultData.ok({ locales, currencies, defaultLocale, defaultCurrency });
    }

    @Get("apps/:appKey/products")
    @Perm("order-service:product:read")
    async products(@Param("appKey") appKey: string, @Query() query: AdminProductsQueryDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.catalog.list(appKey, false, query.subscriptionGroup, undefined, query.status, query.categoryKey) });
    }

    @Get("apps/:appKey/products/:code/preview")
    @Perm("order-service:product:read")
    @Header("Cache-Control", "no-store")
    async previewProduct(@Param("appKey") appKey: string, @Param("code") code: string,
        @Query() query: SubscriptionGroupQueryDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.catalog.preview(appKey, code, query.locale));
    }

    @Get("apps/:appKey/shared-metadata-candidates")
    @Perm("order-service:product:write")
    @Header("Cache-Control", "no-store")
    async sharedMetadataCandidates(@Param("appKey") appKey: string,
        @Query() query: SubscriptionGroupQueryDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.access.sharedMetadataCandidates(query.locale));
    }

    @Get("apps/:appKey/product-types")
    @Perm("order-service:product:read")
    async productTypes(@Param("appKey") appKey: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.catalog.listTypes(appKey) });
    }

    @Put("apps/:appKey/product-types/:typeKey")
    @Perm("order-service:application:write")
    async saveProductType(@Param("appKey") appKey: string, @Param("typeKey") typeKey: string,
        @Body() input: SaveProductTypeDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.catalog.saveType(appKey, typeKey, input));
    }

    @Get("apps/:appKey/product-categories")
    @Perm("order-service:product:read")
    async productCategories(@Param("appKey") appKey: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.catalog.listCategories(appKey) });
    }

    @Put("apps/:appKey/product-categories/:categoryKey")
    @Perm("order-service:product:write")
    async saveProductCategory(@Param("appKey") appKey: string, @Param("categoryKey") categoryKey: string,
        @Body() input: SaveProductCategoryDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.catalog.saveCategory(appKey, categoryKey, input));
    }

    @Delete("apps/:appKey/product-categories/:categoryKey")
    @Perm("order-service:product:write")
    async deleteProductCategory(@Param("appKey") appKey: string, @Param("categoryKey") categoryKey: string,
        @Query("expectedRevision", ParseIntPipe) expectedRevision: number, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        await this.catalog.deleteCategory(appKey, categoryKey, expectedRevision);
        return ResultData.ok({ deleted: true });
    }

    @Get("apps/:appKey/subscription-groups")
    @Perm("order-service:product:read")
    async groups(@Param("appKey") appKey: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.catalog.listGroups(appKey, false) });
    }

    @Put("apps/:appKey/subscription-groups/:groupKey")
    @Perm("order-service:product:write")
    async saveGroup(@Param("appKey") appKey: string, @Param("groupKey") groupKey: string,
        @Body() input: SaveSubscriptionGroupDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.catalog.saveGroup(appKey, groupKey, input.name));
    }

    @Post("apps/:appKey/products")
    @Perm("order-service:product:write")
    async createProduct(@Param("appKey") appKey: string, @Body() input: CreateProductDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        if (input.fulfillmentServiceKey) {
            if (!request.user?.perms?.some(held => matches(held, "order-service:application:write"))) {
                throw new ForbiddenException("Commerce application configuration permission required");
            }
            await this.access.requireDeliveryService(appKey, input.fulfillmentServiceKey);
        }
        return ResultData.ok(await this.catalog.create(appKey, input));
    }

    @Patch("apps/:appKey/products/:code")
    @Perm("order-service:product:write")
    async updateProduct(@Param("appKey") appKey: string, @Param("code") code: string, @Body() input: UpdateProductDto,
        @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        if (input.fulfillmentServiceKey) {
            if (!request.user?.perms?.some(held => matches(held, "order-service:application:write"))) {
                throw new ForbiddenException("Commerce application configuration permission required");
            }
            await this.access.requireDeliveryService(appKey, input.fulfillmentServiceKey);
        }
        return ResultData.ok(await this.catalog.update(appKey, code, input));
    }

    @Get("apps/:appKey/provider-connections")
    @AllowNoPerm()
    async connections(@Param("appKey") appKey: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        const has = (resource: string) => request.user?.perms?.some(held => matches(held, `order-service:${resource}:read`));
        const operator = has("provider");
        if (!operator && !has("product")) throw new ForbiddenException("Product or provider read permission required");
        const items = await this.channels.connections(appKey);
        return ResultData.ok({ items: operator ? items.map(providerConnectionView) : items.map(({ connectionId, accountLabel, providerCode, mode, salesEnabled }) =>
            ({ connectionId, accountLabel, providerCode, mode, salesEnabled })),
            capabilities: await this.channels.capabilities(items), ...(operator ? { federated: await this.channels.candidates() } : {}) });
    }

    @Post("apps/:appKey/provider-connections")
    @Perm("order-service:provider:write")
    async createConnection(@Param("appKey") appKey: string, @Body() input: CreateConnectionDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(providerConnectionView(await this.channels.createConnection(appKey, input, String(request.user!.id))));
    }

    @Patch("apps/:appKey/provider-connections/:connectionId")
    @Perm("order-service:provider:write")
    async updateConnection(@Param("appKey") appKey: string, @Param("connectionId") id: string,
        @Body() input: UpdateConnectionDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(providerConnectionView(await this.channels.setSalesEnabled(appKey, id, input.salesEnabled, String(request.user!.id))));
    }

    @Put("apps/:appKey/provider-connections/:connectionId/execution-origins")
    @Perm("order-service:provider:write")
    async updateConnectionExecutionOrigins(@Param("appKey") appKey: string, @Param("connectionId") id: string,
        @Body() input: UpdateConnectionExecutionOriginsDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(providerConnectionView(await this.channels.setExecutionOrigins(appKey, id, input, String(request.user!.id))));
    }

    @Get("apps/:appKey/provider-connections/:connectionId")
    @Perm("order-service:provider:read")
    async connection(@Param("appKey") appKey: string, @Param("connectionId") id: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(providerConnectionView(await this.channels.connectionDetails(appKey, id)));
    }

    @Post("apps/:appKey/provider-connections/:connectionId/check")
    @HttpCode(200)
    @Perm("order-service:provider:write")
    async checkConnection(@Param("appKey") appKey: string, @Param("connectionId") id: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(salesCheckView(await this.channels.checkConnection(appKey, id)));
    }

    @Get("apps/:appKey/provider-connections/:connectionId/events")
    @Perm("order-service:provider:read")
    async connectionEvents(@Param("appKey") appKey: string, @Param("connectionId") id: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.notifications.diagnostics(appKey, id) });
    }

    @Post("apps/:appKey/provider-connections/:connectionId/events/:eventId/retry")
    @HttpCode(200)
    @Perm("order-service:provider:write")
    async retryEvent(@Param("appKey") appKey: string, @Param("connectionId") id: string,
        @Param("eventId") eventId: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        await this.notifications.retry(appKey, id, eventId);
        return ResultData.ok({ items: await this.notifications.diagnostics(appKey, id) });
    }

    @Get("apps/:appKey/provider-connections/:connectionId/catalog")
    @Perm("order-service:product:read")
    async remoteCatalog(@Param("appKey") appKey: string, @Param("connectionId") id: string, @Query("productId") productId: string,
        @Query("cursor") cursor: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.channels.catalog(appKey, id, productId, cursor));
    }

    @Get("apps/:appKey/provider-connections/:connectionId/catalog/:productId/prices/:priceId")
    @Perm("order-service:product:read")
    async remotePrice(@Param("appKey") appKey: string, @Param("connectionId") id: string, @Param("productId") productId: string,
        @Param("priceId") priceId: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.channels.checkPrice(appKey, id, productId, priceId));
    }

    @Get("apps/:appKey/products/:code/channels")
    @Perm("order-service:product:read")
    async bindings(@Param("appKey") appKey: string, @Param("code") code: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.channels.bindings(appKey, code) });
    }

    @Get("apps/:appKey/products/:code/channels/:connectionId/check")
    @Perm("order-service:product:read")
    async reviewBinding(@Param("appKey") appKey: string, @Param("code") code: string,
        @Param("connectionId") connectionId: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.channels.reviewBinding(appKey, code, connectionId));
    }

    @Put("apps/:appKey/products/:code/channels")
    @Perm("order-service:product:write")
    async bind(@Param("appKey") appKey: string, @Param("code") code: string, @Body() input: ChannelBindingDto,
        @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.channels.saveBinding(appKey, code, input, String(request.user!.id)));
    }

    @Get("apps/:appKey/orders")
    @Perm("order-service:order:read")
    async list(@Param("appKey") appKey: string, @Query() query: AdminOrdersQueryDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.orders.list(appKey, query));
    }

    @Get("apps/:appKey/recovery")
    @Perm("order-service:order:read")
    @Header("Cache-Control", "private, no-store")
    async pendingRecovery(@Param("appKey") appKey: string, @Query() query: AdminRecoveryQueryDto, @Req() request: CommerceRequest) {
        await this.requireOrderReader(appKey, request);
        return ResultData.ok(await this.recovery.list(appKey, query));
    }

    @Post("apps/:appKey/orders/:orderNo/payments/:paymentId/check")
    @Perm("order-service:order:write")
    @HttpCode(200)
    async checkPayment(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Param("paymentId") paymentId: string, @Req() request: CommerceRequest) {
        await this.requireOrderReader(appKey, request);
        this.requireAdminPermission(request, "order-service:order:write");
        return ResultData.ok(await this.recovery.checkPayment(appKey, orderNo, paymentId, String(request.user!.id)));
    }

    @Post("apps/:appKey/orders/:orderNo/refunds/:refundId/check")
    @Perm("order-service:refund:write")
    @HttpCode(200)
    async checkRefund(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Param("refundId") refundId: string, @Req() request: CommerceRequest) {
        await this.requireOrderReader(appKey, request);
        this.requireAdminPermission(request, "order-service:refund:write");
        const { finding } = await this.recovery.checkRefund(appKey, orderNo, refundId, String(request.user!.id));
        return ResultData.ok({ finding });
    }

    @Get("apps/:appKey/orders/:orderNo")
    @Perm("order-service:order:read")
    async order(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.orders.get(appKey, orderNo));
    }

    @Get("apps/:appKey/orders/:orderNo/workspace")
    @Perm("order-service:order:read")
    async orderWorkspace(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.orders.adminDetail(appKey, orderNo));
    }

    @Post("apps/:appKey/orders/:orderNo/refunds")
    @HttpCode(200)
    @Perm("order-service:refund:write")
    async refund(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Body() input: CreateRefundDto,
        @Req() request: CommerceRequest) {
        await this.requireOrderReader(appKey, request);
        return ResultData.ok(await this.refunds.request(appKey, orderNo, String(request.user!.id), input));
    }

    @Post("apps/:appKey/orders/:orderNo/refunds/:refundId/recover")
    @HttpCode(200)
    @Perm("order-service:refund:write")
    async recoverRefund(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Param("refundId") refundId: string, @Req() request: CommerceRequest) {
        await this.requireOrderReader(appKey, request);
        this.requireAdminPermission(request, "order-service:refund:write");
        const { refund } = await this.recovery.checkRefund(appKey, orderNo, refundId, String(request.user!.id), true);
        return ResultData.ok(refund);
    }

    private async requireOrderReader(appKey: string, request: CommerceRequest) {
        await this.access.admin(appKey, request);
        this.requireAdminPermission(request, "order-service:order:read");
    }

    private requireAdminPermission(request: CommerceRequest, permission: string) {
        if (!request.user?.perms?.some(code => matches(code, permission))) {
            throw new ForbiddenException("Commerce order permission required");
        }
    }

    @Post("apps/:appKey/orders/:orderNo/sync")
    @Perm("order-service:order:write")
    @HttpCode(200)
    async syncOrder(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        await this.payments.reconcile(appKey, orderNo);
        return ResultData.ok(await this.orders.get(appKey, orderNo));
    }

    @Post("apps/:appKey/orders/:orderNo/refunds/sync")
    @Perm("order-service:order:write")
    @HttpCode(200)
    async syncRefunds(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        await this.refunds.sync(appKey, orderNo);
        return ResultData.ok(await this.orders.get(appKey, orderNo));
    }

    @Get("apps/:appKey/subscriptions/:subscriptionId")
    @Perm("order-service:order:read")
    async subscription(@Param("appKey") appKey: string, @Param("subscriptionId") subscriptionId: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.subscriptions.getAdmin(appKey, subscriptionId));
    }

    @Post("apps/:appKey/subscriptions/:subscriptionId/sync")
    @HttpCode(200)
    @Perm("order-service:order:write")
    async sync(@Param("appKey") appKey: string, @Param("subscriptionId") subscriptionId: string,
        @Body() _input: SubscriptionActionDto, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok(await this.subscriptions.sync(appKey, subscriptionId));
    }

    @Post("apps/:appKey/subscriptions/:subscriptionId/cancel")
    @HttpCode(200)
    @Perm("order-service:subscription:cancel")
    async cancelSubscription(@Param("appKey") appKey: string, @Param("subscriptionId") subscriptionId: string,
        @Body() input: AdminCancelSubscriptionDto, @Req() request: CommerceRequest) {
        await this.requireOrderReader(appKey, request);
        return ResultData.ok(await this.subscriptions.adminCancel(appKey, subscriptionId, String(request.user!.id), input.reason));
    }

    @Get("apps/:appKey/orders/:orderNo/events")
    @Perm("order-service:order:read")
    async audit(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        return ResultData.ok({ items: await this.orders.audit(appKey, orderNo) });
    }

    @Post("apps/:appKey/orders/:orderNo/fulfillment/retry")
    @HttpCode(200)
    @Perm("order-service:order:write")
    async retry(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.admin(appKey, request);
        await this.fulfillment.deliver(appKey, orderNo, true, String(request.user!.id));
        return ResultData.ok(await this.orders.get(appKey, orderNo));
    }
}

@Controller("v1/apps/:appKey")
@ServiceAuth()
@RequireGrant("order:verify")
export class CommerceVerificationController {
    constructor(private readonly access: CommerceAccess, private readonly orders: CommerceOrderService,
        private readonly payments: CommercePaymentService, private readonly subscriptions: CommerceSubscriptionService,
        private readonly delivery: CommerceDeliveryService, private readonly catalog: CommerceCatalogService,
        private readonly refunds: CommerceRefundsService, private readonly fulfillment: CommerceFulfillmentService,
        private readonly channels: CommerceChannelsService, private readonly checkouts: CommerceCheckoutService) {}

    @Post("checkouts")
    @RequireGrant("commerce:transaction:prepare")
    @Header("Cache-Control", "private, no-store")
    async checkoutLink(@Param("appKey") appKey: string, @Body() input: DraftCheckoutDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.checkouts.draft(appKey, input.quoteId, request.serviceIdentity!.key));
    }

    @Post("transactions")
    @RequireGrant("commerce:transaction:prepare")
    @Header("Cache-Control", "private, no-store")
    async prepareTransaction(@Param("appKey") appKey: string, @Body() input: PrepareTransactionDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        const { key, grants } = request.serviceIdentity!;
        return ResultData.ok(await this.channels.prepareTransaction(appKey, (await this.access.application(appKey)).realmKey,
            key, grants?.includes("commerce:transaction:price") === true, input));
    }

    @Get("products")
    @Header("Cache-Control", "private, no-store")
    async products(@Param("appKey") appKey: string, @Query() query: SubscriptionGroupQueryDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok({ items: await this.catalog.list(appKey, true, query.subscriptionGroup, query.locale, undefined, query.categoryKey) });
    }

    @Get("products/:code/extensions")
    @Header("Cache-Control", "private, no-store")
    async productExtensions(@Param("appKey") appKey: string, @Param("code") code: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.catalog.getExtensions(appKey, code));
    }

    @Put("products/:code/extensions")
    @RequireGrant("commerce:product-extensions:write")
    async replaceProductExtensions(@Param("appKey") appKey: string, @Param("code") code: string,
        @Body() input: ProductExtensionsDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.catalog.replaceExtensions(appKey, code, input.extensions, request.serviceIdentity!.key));
    }

    @Get("subscription-groups")
    @Header("Cache-Control", "private, no-store")
    async groups(@Param("appKey") appKey: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok({ items: await this.catalog.listGroups(appKey, false) });
    }

    @Get("subscriptions")
    @Header("Cache-Control", "private, no-store")
    async listSubscriptions(@Param("appKey") appKey: string, @Query() query: BusinessSubscriptionsQueryDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        const { realmKey, userId, subscriptionGroup } = query;
        return ResultData.ok({ items: await this.subscriptions.list(appKey, { realmKey, userId }, subscriptionGroup) });
    }

    @Get("fulfillments")
    @Header("Cache-Control", "private, no-store")
    async fulfillments(@Param("appKey") appKey: string, @Query("cursor") cursor: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.delivery.fulfillmentPage(appKey, request.serviceIdentity!.key, cursor));
    }

    @Get("refund-changes")
    @Header("Cache-Control", "private, no-store")
    async refundChanges(@Param("appKey") appKey: string, @Query("cursor") cursor: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.delivery.refundPage(appKey, request.serviceIdentity!.key, cursor));
    }

    @Post("orders/:orderNo/refunds")
    @RequireGrant("commerce:refund:request")
    async requestRefund(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Body() input: CreateRefundDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        const serviceKey = request.serviceIdentity!.key;
        return ResultData.ok(await this.refunds.request(appKey, orderNo, serviceKey, input, serviceKey));
    }

    @Post("orders/:orderNo/refunds/:refundId/recover")
    @RequireGrant("commerce:refund:request")
    async recoverBusinessRefund(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Param("refundId") refundId: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.refunds.recover(appKey, orderNo, refundId, request.serviceIdentity!.key));
    }

    @Put("orders/:orderNo/fulfillment")
    @RequireGrant("commerce:fulfillment:report")
    async reportFulfillment(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Body() input: ReportFulfillmentDto, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        return ResultData.ok(await this.fulfillment.report(appKey, orderNo, request.serviceIdentity!.key, input.receipt));
    }

    @Get("orders/:orderNo")
    async order(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        await this.orders.requireBusinessOrder(appKey, orderNo, request.serviceIdentity!.key);
        return ResultData.ok(await this.orders.get(appKey, orderNo));
    }

    @Get("orders/:orderNo/payments/:paymentId")
    async payment(@Param("appKey") appKey: string, @Param("orderNo") orderNo: string,
        @Param("paymentId") paymentId: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        await this.orders.requireBusinessOrder(appKey, orderNo, request.serviceIdentity!.key);
        return ResultData.ok(await this.payments.getPayment(appKey, orderNo, paymentId));
    }

    @Get("subscriptions/:subscriptionId")
    async subscription(@Param("appKey") appKey: string, @Param("subscriptionId") subscriptionId: string, @Req() request: CommerceRequest) {
        await this.access.service(appKey, request);
        const subscription = await this.subscriptions.get(appKey, subscriptionId);
        await this.orders.requireBusinessOrder(appKey, subscription.initialOrderNo, request.serviceIdentity!.key);
        return ResultData.ok(subscription);
    }
}

@Controller("public/v1/checkout/:sessionId")
@ClientUserAuth()
export class CommerceCheckoutController {
    constructor(private readonly checkouts: CommerceCheckoutService) {}

    @Post("view")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async view(@Param("sessionId") id: string, @Body() _input: SubscriptionActionDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.view(id, request));
    }

    @Post("quote")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async quote(@Param("sessionId") id: string, @Body() input: CreateQuoteDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.quote(id, request, input));
    }

    @Post("confirm")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async confirm(@Param("sessionId") id: string, @Body() input: DraftCheckoutDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.confirm(id, request, input.quoteId));
    }

    @Post("open")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async open(@Param("sessionId") id: string, @Body() input: PayOrderDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.open(id, request, input.retryOf));
    }

    @Post("refresh")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async refresh(@Param("sessionId") id: string, @Body() _input: SubscriptionActionDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.refresh(id, request));
    }

    @Post("complete")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async complete(@Param("sessionId") id: string, @Body() input: CheckoutPaymentDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.finish(id, request, input.paymentId, false));
    }

    @Post("cancel")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async cancel(@Param("sessionId") id: string, @Body() input: CheckoutPaymentDto, @Req() request: CommerceRequest) {
        return ResultData.ok(await this.checkouts.finish(id, request, input.paymentId, true));
    }
}
