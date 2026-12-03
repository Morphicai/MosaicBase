import { forwardRef, Module } from "@nestjs/common";
import { NotificationConfigurationController } from "./notification-configuration.controller";
import { NotificationDeliveryService } from "./notification-delivery.service";
import { NotificationConnectionsService } from "./notification-connections.service";
import { NOTIFICATION_DRIVERS, NotificationDriverRegistry } from "./notification-driver.registry";
import { ResendNotificationDriver } from "./providers/resend.driver";
import { AliyunSmsDriver } from "./providers/aliyun-sms.driver";
import { SmtpNotificationDriver } from "./providers/smtp.driver";
import { TwilioSmsDriver } from "./providers/twilio-sms.driver";
import { NotificationDirectService } from "./notification-direct.service";
import type { NotificationDriver } from "./notification-driver";
import { SecretsModule } from "../secrets/secrets.module";
import { SiteModule } from "../site/site.module";
import { NotificationScenesService } from "./notification-scenes.service";
import { NotificationTemplatesService } from "./notification-templates.service";
import { NotificationReceiptsController } from "./notification-receipts.controller";
import { NotificationRecordsService } from "./notification-records.service";
import { NotificationInvitationsService } from "./notification-invitations.service";
import { NotificationApplicationController } from "./notification-application.controller";
import { NotificationHooksController } from "./notification-hooks.controller";
import { NotificationHooksService } from "./notification-hooks.service";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";

@Module({
    imports: [SecretsModule, SiteModule, ServiceOpsModule, forwardRef(() => AuthModule)],
    controllers: [NotificationConfigurationController, NotificationReceiptsController, NotificationApplicationController, NotificationHooksController],
    providers: [
        NotificationDeliveryService,
        NotificationConnectionsService,
        NotificationDirectService,
        NotificationScenesService,
        NotificationTemplatesService,
        NotificationRecordsService,
        NotificationInvitationsService,
        NotificationHooksService,
        { provide: NOTIFICATION_DRIVERS, useFactory: () => [new ResendNotificationDriver(), new AliyunSmsDriver(), new SmtpNotificationDriver(), new TwilioSmsDriver()] },
        {
            provide: NotificationDriverRegistry,
            inject: [NOTIFICATION_DRIVERS],
            useFactory: (drivers: NotificationDriver[]) => new NotificationDriverRegistry(drivers),
        },
    ],
    exports: [NotificationDeliveryService, NotificationScenesService, NotificationInvitationsService],
})
export class NotificationModule {}
