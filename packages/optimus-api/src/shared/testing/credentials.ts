/**
 * 集成测试与本地验收共用的管理员凭据。
 *
 * 为什么要有这个文件：这些凭据原本作为字面量散落在十几个 spec 里，同一件事
 * 出现了 `integration-test-password`、`test123456`、`password123` 等多种写法，
 * 账号名更是每个 spec 自己起一个（`contentadmin`/`siteadmin`/`locadmin`/
 * `sqliteadmin`/`onboardadmin`）。手工跑验收时又要另记一套，于是每起一个新库
 * 就随手再起一个账号，最终没人说得清"当前这套该用哪个"。
 *
 * 约定：**只在这里改**。spec 引用常量，不再写字面量；本地手工 Setup 也用
 * 同一组值，这样文档、脚本和人工验收说的是同一件事。
 *
 * 约束来自 `InitializeSystemDto`：account 5–20 字符、password 至少 6 字符。
 * 下面的取值同时满足两者，改的时候别越界。
 *
 * 注意这是**测试凭据**，不是生产默认密码——API 不会用这些值创建任何账号，
 * 只有在测试或本地环境显式调用 Setup 时才会写入。生产部署由部署者自己设定。
 */
export const TEST_ADMIN_ACCOUNT = "admin";

export const TEST_ADMIN_PASSWORD = "Optimus-Dev-2026";

/** Setup 时可选的站点名，供断言站点配置的 spec 复用。 */
export const TEST_SITE_NAME = "Test Site";

/** 测试环境的验证码：`TestModeDetector.isTestMode()` 为真时固定为这个值。 */
export const TEST_CAPTCHA_ID = "test-captcha-id";

export const TEST_CAPTCHA_CODE = "1111";

/** 一次性构造 Setup 请求体，省掉每个 spec 重复拼同样的三个字段。 */
export function testAdminCredentials(siteName: string = TEST_SITE_NAME) {
    return { account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD, siteName };
}

/** 一次性构造登录请求体，含测试模式验证码。 */
export function testAdminLogin() {
    return {
        account: TEST_ADMIN_ACCOUNT,
        password: TEST_ADMIN_PASSWORD,
        captchaId: TEST_CAPTCHA_ID,
        verifyCode: TEST_CAPTCHA_CODE,
    };
}
