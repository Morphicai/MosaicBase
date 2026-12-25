import { getTestServerUrl, getDatabaseHelper, getDatabaseStats } from "../setup";
import { HttpClientHelper } from "../utils/http-client.helper";

// 使用HTTP客户端助手管理连接
let httpClient: HttpClientHelper;

describe("Test Setup Validation (E2E)", () => {
    beforeAll(() => {
        // 获取HTTP客户端实例
        httpClient = HttpClientHelper.getInstance();
    });

    afterAll(async () => {
        // 清理HTTP客户端
        if (httpClient) {
            await httpClient.cleanup();
        }
        // 重置HTTP客户端单例
        HttpClientHelper.reset();
    });
    describe("Database Setup", () => {
        it("should have database connection established", async () => {
            const databaseHelper = getDatabaseHelper();
            expect(databaseHelper).toBeDefined();
            expect(databaseHelper).not.toBeNull();
        });

        it("should have seed data loaded", async () => {
            const stats = await getDatabaseStats();
            expect(stats).toBeDefined();
            expect(stats.userCount).toBeGreaterThan(0);
            expect(stats.roleCount).toBeGreaterThan(0);

            console.log("📊 Database Stats:", stats);
        });

        it("should have admin user available", async () => {
            const databaseHelper = getDatabaseHelper();
            const databaseHelperInstance = databaseHelper;
            if (!databaseHelperInstance) {
                throw new Error("Database helper not available");
            }
            const adminUsers = await databaseHelperInstance.query(
                "SELECT * FROM op_sys_user WHERE account = ? AND type = 0",
                ["admin"],
            );

            expect(adminUsers).toBeDefined();
            expect(adminUsers.length).toBeGreaterThan(0);
            expect(adminUsers[0].account).toBe("admin");
            expect(adminUsers[0].type).toBe(0); // 超管类型
        });
    });

    describe("Server Setup", () => {
        it("should have test server running", async () => {
            const serverUrl = getTestServerUrl();
            expect(serverUrl).toBeDefined();
            expect(serverUrl).toMatch(/^http:\/\/localhost:\d+$/);

            console.log("🌐 Test Server URL:", serverUrl);
        });

        it("should respond to health check", async () => {
            const serverUrl = getTestServerUrl();
            const response = await httpClient.get(`${serverUrl}/api`);

            expect(response.status).toBe(200);
        });
    });
});
