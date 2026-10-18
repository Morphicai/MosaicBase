import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, LessThan } from "typeorm";
import { ConfigService } from "@nestjs/config";
import * as zlib from "zlib";
import * as crypto from "crypto";
import mysqldump from "mysqldump";
import { FindBackupsDto } from "./dto/find-backups.dto";
import { BackupFileInfo } from "./interfaces/backup-file-info.interface";
import { BackupRecordEntity } from "./entities/backup-record.entity";

/**
 * 数据库备份服务
 */
@Injectable()
export class DatabaseBackupService {
    private readonly logger = new Logger(DatabaseBackupService.name);
    private readonly encryptionSecret: string;
    private readonly ossPath: string;
    private readonly retentionDays: number;

    constructor(
        private readonly configService: ConfigService,
        @InjectRepository(BackupRecordEntity)
        private readonly backupRecordRepository: Repository<BackupRecordEntity>,
    ) {
        // 环境变量优先，其次配置文件。**代码里不再提供默认值**——
        // 见 assertUsableSecret：一个"默认能用"的备份密钥等于备份没加密
        this.encryptionSecret = this.getConfigValue(
            "BACKUP_ENCRYPTION_SECRET",
            "backup.defaultEncryptionSecret",
        );
        this.ossPath = this.getConfigValue("BACKUP_OSS_PATH", "backup.ossPath", "database-backups");
        this.retentionDays = parseInt(this.getConfigValue("BACKUP_RETENTION_DAYS", "backup.retentionDays", "30"));

        // Backups remain deferred until they have explicit connection ownership.
        // Disabled/deferred backup must not report an installation error for a local-only site.
        if (this.getConfigValue("BACKUP_ENABLED", "backup.enabled", "false") === "true" && !this.secretIsUsable()) {
            this.logger.error(
                "⚠️ BACKUP_ENCRYPTION_SECRET 未配置或仍是占位值——备份与恢复都会被拒绝。" +
                    "备份文件是整库数据,用公开常量加密等于没加密。",
            );
        }
    }

    /**
     * 已经泄露 / 属于占位性质的密钥值。
     *
     * 这些字符串曾经写在配置文件里,而仓库有过一段公开期,所以**必须当作已泄露**。
     * 换成读环境变量但沿用旧值等于没改。
     */
    private static readonly LEAKED_SECRETS = new Set([
        "default-backup-encryption-secret-key-change-in-production",
        "default-backup-encryption-secret-key",
    ]);

    /** 密钥是否可用于加解密。空值与已泄露的占位值都算不可用 */
    private secretIsUsable(): boolean {
        const s = this.encryptionSecret;
        return Boolean(s) && !DatabaseBackupService.LEAKED_SECRETS.has(s);
    }

    /**
     * 加解密前的硬闸。
     *
     * **宁可备份失败,不要静默地用公开常量加密**——失败会有人来问,
     * "加密了但密钥全世界都有"不会有任何人发现。
     */
    private assertUsableSecret(): void {
        if (this.secretIsUsable()) return;
        throw new Error(
            "备份加密密钥未正确配置:请设置环境变量 BACKUP_ENCRYPTION_SECRET(不能沿用配置文件里的占位值)。",
        );
    }

    /**
     * 获取配置值（优先环境变量，其次配置文件，最后默认值）
     */
    private getConfigValue(envKey: string, configKey: string, defaultValue?: string): string {
        // 优先使用环境变量
        const envValue = process.env[envKey];
        if (envValue) {
            return envValue;
        }

        // 其次使用配置文件
        const configValue = this.configService.get<string>(configKey);
        if (configValue) {
            return configValue;
        }

        // 最后使用默认值
        return defaultValue || "";
    }

    /**
     * 使用 mysqldump npm 包导出数据库
     */
    private async dumpDatabase(): Promise<Buffer> {
        try {
            // 从配置中读取数据库连接信息
            const dbHost = this.configService.get<string>("db.mysql.host") || "localhost";
            const dbPort = this.configService.get<number>("db.mysql.port") || 3306;
            const dbUsername = this.configService.get<string>("db.mysql.username") || "root";
            const dbPassword = this.configService.get<string>("db.mysql.password") || "";
            const dbDatabase = this.configService.get<string>("db.mysql.database") || "optimus";

            this.logger.log(`Starting database dump for ${dbDatabase}...`);
            this.logger.log(`Connection: ${dbUsername}@${dbHost}:${dbPort}`);

            // 使用 mysqldump npm 包导出数据库
            const result = await mysqldump({
                connection: {
                    host: dbHost,
                    port: dbPort,
                    user: dbUsername,
                    password: dbPassword,
                    database: dbDatabase,
                },
                dumpToFile: null, // 不写入文件，直接返回 SQL
                dump: {
                    schema: {
                        table: {
                            ifNotExist: true, // 添加 IF NOT EXISTS
                            dropIfExist: true, // 添加 DROP TABLE IF EXISTS
                        },
                    },
                    data: {
                        format: true, // 格式化 SQL
                        maxRowsPerInsertStatement: 1000, // 每个 INSERT 语句最多 1000 行
                    },
                    trigger: {
                        delimiter: "$$", // 触发器分隔符
                        dropIfExist: true,
                    },
                },
            });

            // 将 SQL 字符串转换为 Buffer
            const sqlContent = result.dump.schema + "\n" + result.dump.data + "\n" + result.dump.trigger;
            const buffer = Buffer.from(sqlContent, "utf8");

            this.logger.log(
                `Database dump completed successfully. Size: ${(buffer.length / 1024 / 1024).toFixed(2)} MB`,
            );
            return buffer;
        } catch (error) {
            this.logger.error("Failed to dump database", error);
            throw new Error(`Database dump failed: ${error.message}`);
        }
    }

    /**
     * 压缩数据库转储文件
     */
    private async compressData(data: Buffer): Promise<Buffer> {
        try {
            this.logger.log("Compressing database dump...");

            return new Promise((resolve, reject) => {
                zlib.gzip(data, { level: 6 }, (error, compressed) => {
                    if (error) {
                        reject(error);
                    } else {
                        this.logger.log(
                            `Compression completed. Original: ${data.length} bytes, Compressed: ${compressed.length} bytes`,
                        );
                        resolve(compressed);
                    }
                });
            });
        } catch (error) {
            this.logger.error("Failed to compress data", error);
            throw new Error(`Data compression failed: ${error.message}`);
        }
    }

    /**
     * 从密钥派生 AES-256 所需的 key 和 IV
     */
    private deriveKeyAndIV(secret: string): { key: Buffer; iv: Buffer } {
        try {
            // 使用 SHA-256 派生 32 字节的 key
            const key = crypto.createHash("sha256").update(secret).digest();

            // 使用 MD5 派生 16 字节的 IV
            const iv = crypto.createHash("md5").update(secret).digest();

            return { key, iv };
        } catch (error) {
            this.logger.error("Failed to derive key and IV", error);
            throw new Error(`Key derivation failed: ${error.message}`);
        }
    }

    /**
     * 加密压缩后的数据
     * 使用 AES-256-CBC 加密
     */
    private async encryptData(data: Buffer): Promise<Buffer> {
        try {
            this.assertUsableSecret();
            this.logger.log("Encrypting backup data...");

            const { key, iv } = this.deriveKeyAndIV(this.encryptionSecret);

            // 创建加密器
            const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);

            // 加密数据
            const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);

            this.logger.log(`Encryption completed. Size: ${encrypted.length} bytes`);
            return encrypted;
        } catch (error) {
            this.logger.error("Failed to encrypt data", error);
            throw new Error(`Data encryption failed: ${error.message}`);
        }
    }

    /**
     * 生成备份文件名
     * 格式：backup-{type}-YYYYMMDD-HHmmss.sql.gz.enc
     */
    private generateBackupFileName(backupType: "auto" | "manual"): string {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const hours = String(now.getHours()).padStart(2, "0");
        const minutes = String(now.getMinutes()).padStart(2, "0");
        const seconds = String(now.getSeconds()).padStart(2, "0");

        const timestamp = `${year}${month}${day}-${hours}${minutes}${seconds}`;
        return `backup-${backupType}-${timestamp}.sql.gz.enc`;
    }

    /**
     * 执行数据库备份
     * @param backupType 备份类型
     */
    async executeBackup(backupType: "auto" | "manual"): Promise<BackupFileInfo> {
        throw new ServiceUnavailableException("BACKUP_STORAGE_INTEGRATION_DEFERRED");
    }

    /**
     * 解密加密后的数据
     * 使用 AES-256-CBC 解密
     * @param encryptedData 加密的数据
     * @returns 解密后的数据
     */
    private async decryptData(encryptedData: Buffer): Promise<Buffer> {
        try {
            this.assertUsableSecret();
            this.logger.log("Decrypting backup data...");

            const { key, iv } = this.deriveKeyAndIV(this.encryptionSecret);

            // 创建解密器
            const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);

            // 解密数据
            const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);

            this.logger.log(`Decryption completed. Size: ${decrypted.length} bytes`);
            return decrypted;
        } catch (error) {
            this.logger.error("Failed to decrypt data", error);
            throw new Error(`Data decryption failed: ${error.message}`);
        }
    }

    /**
     * 下载并解密备份文件
     * 返回解密后的 .sql.gz 文件流
     * @param fileKey 文件键名
     * @returns 解密后的文件 Buffer
     */
    async downloadAndDecryptBackup(fileKey: string): Promise<Buffer> {
        throw new ServiceUnavailableException("BACKUP_STORAGE_INTEGRATION_DEFERRED");
    }

    /**
     * 生成备份文件的下载 URL
     * 生成临时访问 URL 并重定向，无需解密
     * @param fileKey 文件键名
     * @param expiresIn 过期时间（秒），默认 3600 秒（1 小时）
     * @returns 临时访问 URL
     */
    async generateDownloadUrl(fileKey: string, expiresIn = 3600): Promise<string> {
        throw new ServiceUnavailableException("BACKUP_STORAGE_INTEGRATION_DEFERRED");
    }

    /**
     * 列出所有备份文件
     * 从数据库读取备份记录
     */
    async listBackups(query: FindBackupsDto): Promise<{ list: BackupFileInfo[]; total: number }> {
        try {
            this.logger.log(`Listing backups with query: ${JSON.stringify(query)}`);

            // 构建查询条件
            const where: any = {
                status: "success", // 只显示成功的备份
            };

            // 按备份类型筛选
            if (query.backupType) {
                where.backupType = query.backupType;
            }

            // 按日期范围筛选
            if (query.startDate && query.endDate) {
                const endDate = new Date(query.endDate);
                endDate.setHours(23, 59, 59, 999);
                where.startTime = {
                    $gte: new Date(query.startDate),
                    $lte: endDate,
                };
            } else if (query.startDate) {
                where.startTime = { $gte: new Date(query.startDate) };
            } else if (query.endDate) {
                const endDate = new Date(query.endDate);
                endDate.setHours(23, 59, 59, 999);
                where.startTime = { $lte: endDate };
            }

            // 查询总数
            const total = await this.backupRecordRepository.count({ where });

            // 查询分页数据
            const page = query.page || 1;
            const size = query.size || 10;
            const skip = (page - 1) * size;

            const records = await this.backupRecordRepository.find({
                where,
                order: {
                    startTime: "DESC", // 按备份时间降序
                },
                skip,
                take: size,
            });

            // 转换为 BackupFileInfo 格式
            const list: BackupFileInfo[] = records.map((record) => ({
                fileName: record.fileName,
                fileKey: record.fileKey,
                fileSize: record.fileSize,
                createdAt: record.startTime,
                backupType: record.backupType as "auto" | "manual",
                storageProvider: record.storageProvider,
            }));

            this.logger.log(`Found ${total} backups, returning ${list.length} for page ${page}`);

            return {
                list,
                total,
            };
        } catch (error) {
            this.logger.error(`Failed to list backups: ${error.message}`, error.stack);
            throw new Error(`Failed to list backups: ${error.message}`);
        }
    }

    /**
     * 获取备份统计信息
     * 从数据库统计
     */
    async getBackupStats(): Promise<{
        totalBackups: number;
        totalSize: number;
        autoBackups: number;
        manualBackups: number;
        oldestBackup: Date | null;
        newestBackup: Date | null;
    }> {
        try {
            this.logger.log("Calculating backup statistics...");

            // 统计成功的备份
            const successRecords = await this.backupRecordRepository.find({
                where: { status: "success" },
                order: { startTime: "ASC" },
            });

            const totalBackups = successRecords.length;
            const totalSize = successRecords.reduce((sum, record) => sum + Number(record.fileSize), 0);
            const autoBackups = successRecords.filter((r) => r.backupType === "auto").length;
            const manualBackups = successRecords.filter((r) => r.backupType === "manual").length;
            const oldestBackup = successRecords.length > 0 ? successRecords[0].startTime : null;
            const newestBackup = successRecords.length > 0 ? successRecords[successRecords.length - 1].startTime : null;

            this.logger.log(
                `Backup statistics: total=${totalBackups}, size=${totalSize}, auto=${autoBackups}, manual=${manualBackups}`,
            );

            return {
                totalBackups,
                totalSize,
                autoBackups,
                manualBackups,
                oldestBackup,
                newestBackup,
            };
        } catch (error) {
            this.logger.error(`Failed to get backup statistics: ${error.message}`, error.stack);
            throw new Error(`Failed to get backup statistics: ${error.message}`);
        }
    }

    /**
     * 清理超过保留天数的备份文件
     * 默认清理 30 天前的备份
     * @returns 删除的文件数量
     */
    async cleanupExpiredBackups(): Promise<number> {
        throw new ServiceUnavailableException("BACKUP_STORAGE_INTEGRATION_DEFERRED");
    }
}
