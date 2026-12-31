import { CommerceSubscriptionRevision1797382800020 } from "./migrations/1797382800020-CommerceSubscriptionRevision";
import { CommerceRecoveryAudit1797382800021 } from "./migrations/1797382800021-CommerceRecoveryAudit";
import { CommerceStorefrontHandoff1797382800022 } from "./migrations/1797382800022-CommerceStorefrontHandoff";
import { CommerceUnifiedCheckout1797382800019 } from "./migrations/1797382800019-CommerceUnifiedCheckout";
import { CommerceCheckout1797382800018 } from "./migrations/1797382800018-CommerceCheckout";
import { CommerceCheckoutEntry1797382800017 } from "./migrations/1797382800017-CommerceCheckoutEntry";
import { CommerceProviderCreation1797382800016 } from "./migrations/1797382800016-CommerceProviderCreation";
import { CommerceProductCategories1797382800013 } from "./migrations/1797382800013-CommerceProductCategories";
import { CommerceProductTypes1797382800014 } from "./migrations/1797382800014-CommerceProductTypes";
import { CommercePublishedContent1797382800015 } from "./migrations/1797382800015-CommercePublishedContent";
import { CommerceContentApp1797382800012 } from "./migrations/1797382800012-CommerceContentApp";
import { CommerceSalesPlans1797382800011 } from "./migrations/1797382800011-CommerceSalesPlans";
import { CommerceSharedShop1797382800010 } from "./migrations/1797382800010-CommerceSharedShop";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import type { TypeOrmModuleOptions } from "@nestjs/typeorm";
import { commerceEntities } from "./business/commerce/commerce.entity";
import { ServiceInstallEntity } from "./install/entities/service-install.entity";
import { CommerceInitial1797382800000 } from "./migrations/1797382800000-CommerceInitial";
import { CommerceRefundApplication1797382800001 } from "./migrations/1797382800001-CommerceRefundApplication";
import { CommerceMockCheckout1797382800002 } from "./migrations/1797382800002-CommerceMockCheckout";
import { CommerceProviderCapability1797382800003 } from "./migrations/1797382800003-CommerceProviderCapability";
import { CommerceAdminWorkspace1797382800004 } from "./migrations/1797382800004-CommerceAdminWorkspace";
import { CommerceAppMarkets1797382800009 } from "./migrations/1797382800009-CommerceAppMarkets";
import { CommerceExternalPurchases1797382800008 } from "./migrations/1797382800008-CommerceExternalPurchases";
import { CommerceProductExtensions1797382800007 } from "./migrations/1797382800007-CommerceProductExtensions";
import { CommerceSubscriptionGroups1797382800006 } from "./migrations/1797382800006-CommerceSubscriptionGroups";
import { CommerceSalesRevision1797382800005 } from "./migrations/1797382800005-CommerceSalesRevision";

export const commerceMigrations = [
    CommerceInitial1797382800000, CommerceRefundApplication1797382800001, CommerceMockCheckout1797382800002,
    CommerceProviderCapability1797382800003, CommerceAdminWorkspace1797382800004, CommerceSalesRevision1797382800005,
    CommerceSubscriptionGroups1797382800006, CommerceProductExtensions1797382800007, CommerceExternalPurchases1797382800008,
    CommerceAppMarkets1797382800009, CommerceSharedShop1797382800010, CommerceSalesPlans1797382800011,
    CommerceContentApp1797382800012, CommerceProductCategories1797382800013, CommerceProductTypes1797382800014,
    CommercePublishedContent1797382800015, CommerceProviderCreation1797382800016, CommerceCheckoutEntry1797382800017,
    CommerceCheckout1797382800018, CommerceUnifiedCheckout1797382800019, CommerceSubscriptionRevision1797382800020,
    CommerceRecoveryAudit1797382800021, CommerceStorefrontHandoff1797382800022,
];

export function commerceDatabaseConfig(): TypeOrmModuleOptions {
    const config = createDatabaseConfig({
        entities: [...commerceEntities, ServiceInstallEntity],
        migrations: commerceMigrations,
        synchronize: false,
        fallbackSqlitePath: "./data/commerce.sqlite",
    });
    if (config.type === "better-sqlite3" && config.database !== ":memory:") {
        mkdirSync(dirname(config.database), { recursive: true });
    }
    return config;
}
