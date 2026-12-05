import { Inject, Injectable, OnApplicationShutdown, Provider } from "@nestjs/common";
import { Connection } from "typeorm";
import { OssEntity } from "./oss.entity";
import { STORAGE_ENTITIES } from "./storage.entity";

export const MEDIA_DATABASE = Symbol("MEDIA_DATABASE");
export const MEDIA_FILE_REPOSITORY = Symbol("MEDIA_FILE_REPOSITORY");
const CONTENT_MEDIA_CONNECTION = "mosaic-content-media";
const postgresConnectionFailures = new Map([
    ["55000", "database is not currently accepting connections"],
    ["3D000", "database does not exist"],
    ["28P01", "database authentication failed"],
    ["42501", "database connection permission denied"],
    ["57P03", "server is starting or shutting down"],
    ["ECONNREFUSED", "server refused the connection"],
    ["ETIMEDOUT", "connection timed out"],
    ["ENOTFOUND", "could not resolve the server address"],
]);

export function isContentMediaDatabase(connection: Connection): boolean {
    return connection.name === CONTENT_MEDIA_CONNECTION;
}

@Injectable()
export class MediaDatabaseLifecycle implements OnApplicationShutdown {
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection) {}

    async onApplicationShutdown() {
        if (isContentMediaDatabase(this.db) && this.db.isConnected) await this.db.close();
    }
}

export const mediaDatabaseProviders: Provider[] = [
    {
        provide: MEDIA_DATABASE,
        inject: [Connection],
        async useFactory(platform: Connection) {
            const url = process.env.MOSAIC_CONTENT_POSTGRES_URL;
            console.log('[media-database] useFactory called, URL:', url ? url.replace(/:[^:@]+@/, ':***@') : 'NOT SET');
            if (!url) return platform;
            // 媒体元数据存储到内容库（PG），平台库可以是 SQLite/MySQL/PostgreSQL
            // 不再强制平台连接必须 PostgreSQL

            let database = "configured database";
            try {
                const configuredName = decodeURIComponent(new URL(url).pathname.slice(1));
                if (/^[a-zA-Z0-9_.-]{1,63}$/.test(configuredName)) database = configuredName;

                // Repository metadata is already normalized by the PostgreSQL platform initializer.
                const connection = new Connection({
                    name: CONTENT_MEDIA_CONNECTION,
                    type: "postgres",
                    url,
                    entities: [OssEntity, ...STORAGE_ENTITIES],
                    synchronize: false,
                    applicationName: CONTENT_MEDIA_CONNECTION,
                    extra: { max: 3, connectionTimeoutMillis: 3000, statement_timeout: 10000, idle_in_transaction_session_timeout: 15000 },
                });
                return await connection.connect();
            } catch (error) {
                console.error('[media-database] Connection error:', error);
                console.error('[media-database] Error code:', (error as NodeJS.ErrnoException)?.code);
                console.error('[media-database] Error message:', (error as Error)?.message);
                const reason = postgresConnectionFailures.get((error as NodeJS.ErrnoException)?.code) ?? "connection failed";
                throw new Error(`Media catalog cannot connect to Postgres content database (${database}): ${reason}`);
            }
        },
    },
    {
        provide: MEDIA_FILE_REPOSITORY,
        inject: [MEDIA_DATABASE],
        useFactory: (db: Connection) => db.getRepository(OssEntity),
    },
    MediaDatabaseLifecycle,
];
