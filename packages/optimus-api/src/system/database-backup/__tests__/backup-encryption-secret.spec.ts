/**
 * 备份加密密钥的可用性判定。
 *
 * 备份文件是**整库数据**。原先 dev.yml / prod.yml 都写着
 * `default-backup-encryption-secret-key-change-in-production`,代码里还有第二层
 * 默认值——生产只要忘了配 env,备份就用一个写在仓库里的常量加密,而仓库有过公开期。
 *
 * 这里钉住的是那个取舍:**宁可备份失败,也不静默地用公开常量加密**。
 * 失败会有人来问;"加密了但密钥全世界都有"不会有任何人发现。
 *
 * 只测密钥判定这一段,mysqldump / 存储 / 仓储全部打桩——这条断言的价值在于
 * 判据本身,不在于能不能真的备份出一个文件。
 */
import { DatabaseBackupService } from "../database-backup.service";

describe("DatabaseBackupService 加密密钥判定", () => {
    const ORIGINAL = process.env.BACKUP_ENCRYPTION_SECRET;

    /** 只有密钥这一项走 configService,其余给最省的桩 */
    const make = (secret?: string) => {
        if (secret === undefined) delete process.env.BACKUP_ENCRYPTION_SECRET;
        else process.env.BACKUP_ENCRYPTION_SECRET = secret;

        const configService = { get: jest.fn().mockReturnValue(undefined) } as any;
        const storageFactory = {
            create: jest.fn().mockReturnValue({}),
            getStorageProvider: jest.fn().mockReturnValue("memory"),
        } as any;
        const repo = {} as any;
        return new DatabaseBackupService(configService, storageFactory, repo);
    };

    // assertUsableSecret 是 private;这条断言的对象就是它,所以显式绕过可见性,
    // 而不是为了测试把它改成 public——可见性是给调用方的约束,不是给测试的
    const assertSecret = (svc: DatabaseBackupService) => (svc as any).assertUsableSecret();

    afterAll(() => {
        if (ORIGINAL === undefined) delete process.env.BACKUP_ENCRYPTION_SECRET;
        else process.env.BACKUP_ENCRYPTION_SECRET = ORIGINAL;
    });

    it("配了一个真实密钥时放行", () => {
        expect(() => assertSecret(make("a-real-and-unique-backup-key"))).not.toThrow();
    });

    it("没配密钥时拒绝加解密", () => {
        expect(() => assertSecret(make(undefined))).toThrow(/BACKUP_ENCRYPTION_SECRET/);
    });

    it("配成空串等价于没配", () => {
        expect(() => assertSecret(make(""))).toThrow(/BACKUP_ENCRYPTION_SECRET/);
    });

    // 这两个值曾经写在配置文件里,仓库公开过,必须当作已泄露。
    // "改成读环境变量但沿用旧值"是最容易发生的假修复
    it.each([
        "default-backup-encryption-secret-key-change-in-production",
        "default-backup-encryption-secret-key",
    ])("沿用泄露过的占位值 %s 时仍然拒绝", (leaked) => {
        expect(() => assertSecret(make(leaked))).toThrow(/占位值/);
    });

    // 加解密两条路径都必须过闸。只挡住加密的话,拿旧备份去恢复时
    // 又会悄悄用公开常量解密
    it("加密与解密两条路径都调用了这个闸", async () => {
        const svc = make(undefined);
        await expect((svc as any).encryptData(Buffer.from("x"))).rejects.toThrow();
        await expect((svc as any).decryptData(Buffer.from("x"))).rejects.toThrow();
    });
});
