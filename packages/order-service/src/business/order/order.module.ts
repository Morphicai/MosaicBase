import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OrderController } from "./order.controller";
import { AdminOrderController } from "./admin-order.controller";
import { ProductAdminController } from "./product-admin.controller";
import { OrderService } from "./order.service";
import { AdminOrderService } from "./admin-order.service";
import { OrderEntity } from "./entities/order.entity";
import { OrderEventEntity } from "./entities/order-event.entity";
import { ProductEntity } from "./entities/product.entity";
import { OrderFulfillmentEntity } from "./entities/order-fulfillment.entity";
import { ProductFulfillmentRegistry } from "./services/product-handler.service";
import { ProductValidatorService } from "./services/product-validator.service";
import { ProductCatalogService } from "./services/product-catalog.service";
import { OrderFulfillmentService } from "./services/order-fulfillment.service";
import { MockPaymentProvider } from "./services/mock-payment.service";
import { PaymentProviderRegistry, PAYMENT_PROVIDERS } from "./services/payment-provider-registry.service";
import { DatabaseOrderEventSink } from "./services/database-order-event.sink";
import { OrderEventService, ORDER_EVENT_SINKS } from "./services/order-event.service";
import { MultiRegionRoleHandler } from "./handlers/multi-region-role-handler";
import { CreateGuildHandler } from "./handlers/create-guild-handler";
// import { CharacterAllServerHandler } from "./handlers/character-all-server-handler"; // 游戏特定功能
// import { GuildSingleServerHandler } from "./handlers/guild-single-server-handler"; // 游戏特定功能
// import { GuildAllServerHandler } from "./handlers/guild-all-server-handler"; // 游戏特定功能
import { MultiRegionRoleValidator } from "./validators/multi-region-role.validator";
import { CreateGuildValidator } from "./validators/create-guild.validator";
import { InternalOrderController } from "./internal-order.controller";

@Module({
    imports: [TypeOrmModule.forFeature([OrderEntity, OrderEventEntity, ProductEntity, OrderFulfillmentEntity])],
    // 静态 products 路由必须先于 :orderNo 动态路由注册，否则 products 会被当成订单号。
    controllers: [OrderController, ProductAdminController, AdminOrderController, InternalOrderController],
    providers: [
        OrderService,
        AdminOrderService,
        ProductFulfillmentRegistry,
        ProductValidatorService,
        ProductCatalogService,
        OrderFulfillmentService,
        MockPaymentProvider,
        PaymentProviderRegistry,
        {
            provide: PAYMENT_PROVIDERS,
            useFactory: (mockPaymentProvider: MockPaymentProvider) => [mockPaymentProvider],
            inject: [MockPaymentProvider],
        },
        DatabaseOrderEventSink,
        OrderEventService,
        {
            provide: ORDER_EVENT_SINKS,
            useFactory: (databaseSink: DatabaseOrderEventSink) => [databaseSink],
            inject: [DatabaseOrderEventSink],
        },
        MultiRegionRoleHandler,
        CreateGuildHandler,
        // CharacterAllServerHandler, // 游戏特定功能，已移除
        // GuildSingleServerHandler, // 游戏特定功能，已移除
        // GuildAllServerHandler, // 游戏特定功能，已移除
        MultiRegionRoleValidator,
        CreateGuildValidator,
    ],
    exports: [
        OrderService,
        ProductFulfillmentRegistry,
        ProductValidatorService,
        ProductCatalogService,
        OrderFulfillmentService,
        PaymentProviderRegistry,
        OrderEventService,
    ],
})
export class OrderModule {}
