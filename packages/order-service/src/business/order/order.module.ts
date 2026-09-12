import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OrderController } from "./order.controller";
import { AdminOrderController } from "./admin-order.controller";
import { OrderService } from "./order.service";
import { AdminOrderService } from "./admin-order.service";
import { OrderEntity } from "./entities/order.entity";
import { OrderEventEntity } from "./entities/order-event.entity";
import { ProductHandlerService } from "./services/product-handler.service";
import { ProductValidatorService } from "./services/product-validator.service";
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

@Module({
    imports: [TypeOrmModule.forFeature([OrderEntity, OrderEventEntity])],
    controllers: [OrderController, AdminOrderController],
    providers: [
        OrderService,
        AdminOrderService,
        ProductHandlerService,
        ProductValidatorService,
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
        ProductHandlerService,
        ProductValidatorService,
        PaymentProviderRegistry,
        OrderEventService,
    ],
})
export class OrderModule {}
