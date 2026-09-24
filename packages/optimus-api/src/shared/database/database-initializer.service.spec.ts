import { Test, TestingModule } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { Connection, QueryRunner } from "typeorm";
import { DatabaseInitializerService } from "./database-initializer.service";
import { SeedRunnerService } from "./seed-runner.service";

// Mock console.log to avoid noise in tests
const originalConsoleLog = console.log;
beforeAll(() => {
    console.log = jest.fn();
});

afterAll(() => {
    console.log = originalConsoleLog;
});

describe("DatabaseInitializerService", () => {
    let service: DatabaseInitializerService;
    let configService: ConfigService;
    let connection: Connection;
    let queryRunner: QueryRunner;

    beforeEach(async () => {
        const mockQueryRunner = {
            query: jest.fn(),
            startTransaction: jest.fn(),
            commitTransaction: jest.fn(),
            rollbackTransaction: jest.fn(),
            release: jest.fn(),
        };

        const mockConnection = {
            createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
        };

        const mockConfigService = {
            get: jest.fn(),
        };

        const mockSeedRunner = {
            run: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                DatabaseInitializerService,
                {
                    provide: ConfigService,
                    useValue: mockConfigService,
                },
                {
                    provide: SeedRunnerService,
                    useValue: mockSeedRunner,
                },
            ],
        }).compile();

        service = module.get<DatabaseInitializerService>(DatabaseInitializerService);
        configService = module.get<ConfigService>(ConfigService);
        connection = mockConnection as any;
        queryRunner = mockQueryRunner as any;
    });

    it("should be defined", () => {
        expect(service).toBeDefined();
    });

    describe("shouldInitializeDatabase", () => {
        // shouldInitializeDatabase() 内部委托给 getInstallationState() 单点判定
        // 是否需要初始化（不再直接裸查 information_schema.tables）。这里直接
        // mock getInstallationState 本身而不是它内部使用的 queryRunner.hasTable/
        // getRawOne 调用链，因为这组测试意图是验证 shouldInitializeDatabase 的
        // 行为（"installation state 为 null 时返回 true，否则返回 false"），
        // getInstallationState 内部实现细节由它自己的测试覆盖。
        it("should return true for empty database", async () => {
            jest.spyOn(connection, "createQueryRunner").mockReturnValue(queryRunner);
            jest.spyOn(service, "getInstallationState").mockResolvedValueOnce(null); // Empty database

            const result = await service.shouldInitializeDatabase(connection);
            expect(result).toBe(true);
        });

        it("should return true when sys_database_info table does not exist", async () => {
            jest.spyOn(connection, "createQueryRunner").mockReturnValue(queryRunner);
            jest.spyOn(service, "getInstallationState").mockResolvedValueOnce(null); // No op_sys_database_info

            const result = await service.shouldInitializeDatabase(connection);
            expect(result).toBe(true);
        });

        it("should return false when database is already initialized", async () => {
            process.env.NODE_ENV = "development";

            jest.spyOn(connection, "createQueryRunner").mockReturnValue(queryRunner);
            jest.spyOn(service, "getInstallationState").mockResolvedValueOnce({
                schema_version: "2025-10-30",
                seed_version: "2026-09-24.1",
                environment: "development",
                node_env: "development",
                app_version: "",
                initialization_source: "auto",
            }); // Already initialized

            const result = await service.shouldInitializeDatabase(connection);
            expect(result).toBe(false);
        });
    });

    describe("validateInitializationSafety", () => {
        it("should return error for e2e environment without _e2e suffix", async () => {
            process.env.NODE_ENV = "e2e";
            jest.spyOn(configService, "get").mockReturnValue("optimus"); // Wrong name (missing _e2e suffix)

            const result = await service.validateInitializationSafety();

            expect(result.safe).toBe(false);
            expect(result.errors).toContain('E2E environment requires database name to end with "_e2e"');
        });

        it("should be safe for e2e environment with correct database name", async () => {
            process.env.NODE_ENV = "e2e";
            jest.spyOn(configService, "get").mockReturnValue("optimus_e2e");

            const result = await service.validateInitializationSafety();

            expect(result.safe).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        it("should return error for production environment without force flag", async () => {
            process.env.NODE_ENV = "production";
            delete process.env.ALLOW_PROD_INIT;
            jest.spyOn(configService, "get").mockReturnValue("optimus_production");

            const result = await service.validateInitializationSafety(false);

            expect(result.safe).toBe(false);
            expect(result.errors).toContain(
                "Production database initialization requires ALLOW_PROD_INIT=true or explicit force flag",
            );
        });

        it("should be safe for production environment with force flag", async () => {
            process.env.NODE_ENV = "production";
            delete process.env.ALLOW_PROD_INIT;
            jest.spyOn(configService, "get").mockReturnValue("optimus_production");

            const result = await service.validateInitializationSafety(true);

            expect(result.safe).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        it("should be safe for development environment", async () => {
            process.env.NODE_ENV = "development";
            jest.spyOn(configService, "get").mockReturnValue("optimus_dev");

            const result = await service.validateInitializationSafety();

            expect(result.safe).toBe(true);
            expect(result.warnings).toHaveLength(0);
        });
    });

    describe("getCurrentEnvironment", () => {
        it("should return e2e for NODE_ENV=e2e", () => {
            process.env.NODE_ENV = "e2e";

            // Access private method for testing
            const getCurrentEnvironment = (service as any).getCurrentEnvironment.bind(service);
            const result = getCurrentEnvironment();

            expect(result).toBe("e2e");
        });

        it("should return e2e for TEST_MODE=true", () => {
            process.env.NODE_ENV = "development";
            process.env.TEST_MODE = "true";

            const getCurrentEnvironment = (service as any).getCurrentEnvironment.bind(service);
            const result = getCurrentEnvironment();

            expect(result).toBe("e2e");
        });

        it("should return development by default", () => {
            process.env.NODE_ENV = "development";
            delete process.env.TEST_MODE;

            const getCurrentEnvironment = (service as any).getCurrentEnvironment.bind(service);
            const result = getCurrentEnvironment();

            expect(result).toBe("development");
        });
    });

    afterEach(() => {
        // Clean up environment variables
        delete process.env.NODE_ENV;
        delete process.env.TEST_MODE;
        delete process.env.ALLOW_PROD_INIT;
    });
});
