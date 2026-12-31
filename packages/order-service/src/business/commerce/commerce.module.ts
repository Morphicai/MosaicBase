import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OrderEventService } from "../order/services/order-event.service";
import { DatabaseOrderEventSink } from "../order/services/database-order-event.sink";
import { PAYMENT_PROVIDERS, PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceAdminWorkspaceController } from "./commerce-admin-workspace.controller";
import { CommerceAccess } from "./commerce.access";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceCheckoutService } from "./commerce-checkout.service";
import { CommerceCheckoutController, CommerceAdminController, CommerceBuyerController, CommerceVerificationController } from "./commerce.controller";
import { CommerceV2CheckoutController } from "./commerce-v2-checkout.controller";
import { CommerceV2CheckoutService } from "./commerce-v2-checkout.service";
import { CommerceDatabase } from "./commerce.database";
import { CommerceDeliveryService } from "./commerce-delivery.service";
import { CommerceFederatedProviders } from "./commerce-federated-providers";
import { commerceEntities } from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceMockProvider } from "./mock-payment.provider";
import { CommerceSubscriptionService } from "./commerce-subscription.service";
import { PaddlePaymentProvider } from "./paddle-payment.provider";
import { CommerceRefundsService } from "./commerce-refunds.service";
import { CommerceRecoveryService } from "./commerce-recovery.service";
import { CommerceNotifications, CommerceNotificationsController, CommerceProviderEventsController } from "./commerce-notifications";

@Module({
    imports: [TypeOrmModule.forFeature(commerceEntities)],
    controllers: [CommerceV2CheckoutController, CommerceCheckoutController, CommerceAdminWorkspaceController, CommerceBuyerController, CommerceAdminController, CommerceVerificationController, CommerceNotificationsController, CommerceProviderEventsController],
    exports: [CommerceDatabase],
    providers: [CommerceV2CheckoutService, CommerceCheckoutService, CommerceAccess, CommerceDatabase, CommerceCatalogService, CommerceChannelsService, CommerceOrderService, CommercePaymentService, CommerceSubscriptionService,
        CommerceFulfillmentService, CommerceDeliveryService, CommerceRefundsService, CommerceRecoveryService, OrderEventService, DatabaseOrderEventSink,
        CommerceMockProvider, PaddlePaymentProvider, PaymentProviderRegistry, CommerceFederatedProviders, CommerceNotifications,
        { provide: PAYMENT_PROVIDERS, useFactory: (mock: CommerceMockProvider, paddle: PaddlePaymentProvider) => [mock, paddle],
            inject: [CommerceMockProvider, PaddlePaymentProvider] },
    ],
})
export class CommerceModule {}
