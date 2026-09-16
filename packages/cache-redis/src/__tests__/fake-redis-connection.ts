import { EventEmitter } from "node:events";

interface StoredEntry {
    value: string;
    expiresAt: number;
}

/**
 * 最小化的伪 Redis 连接对象，专供 Property 14/15 使用。
 *
 * `ioredis-mock` 是纯内存模拟，`disconnect()` 之后命令依然正常返回，
 * 无法用来触发"连接不可用"这类真实故障路径。design.md 明确允许用
 * "针对本设计封装的最小化伪连接对象"替代——本类就是那个替身：只实现
 * RedisCacheService 实际会调用的那几个方法，并提供 setAvailable()/
 * setUnavailable() 供测试直接控制故障与恢复时机。
 */
export class FakeRedisConnection extends EventEmitter {
    status = "ready";
    private unavailable = false;
    private readonly store = new Map<string, StoredEntry>();

    async connect(): Promise<void> {}

    setUnavailable(): void {
        this.unavailable = true;
        this.status = "close";
        this.emit("close");
    }

    setAvailable(): void {
        this.unavailable = false;
        this.status = "ready";
        this.emit("ready");
    }

    private assertAvailable(): void {
        if (this.unavailable) {
            throw new Error("simulated connection unavailable");
        }
    }

    async set(key: string, value: string, _mode: string, seconds: number): Promise<"OK"> {
        this.assertAvailable();
        this.store.set(key, { value, expiresAt: Date.now() + seconds * 1000 });
        return "OK";
    }

    async get(key: string): Promise<string | null> {
        this.assertAvailable();
        const entry = this.store.get(key);
        if (!entry) return null;
        if (Date.now() >= entry.expiresAt) {
            this.store.delete(key);
            return null;
        }
        return entry.value;
    }

    async exists(key: string): Promise<number> {
        this.assertAvailable();
        const entry = this.store.get(key);
        if (!entry) return 0;
        if (Date.now() >= entry.expiresAt) {
            this.store.delete(key);
            return 0;
        }
        return 1;
    }

    async del(key: string): Promise<number> {
        this.assertAvailable();
        return this.store.delete(key) ? 1 : 0;
    }

    async pttl(key: string): Promise<number> {
        this.assertAvailable();
        const entry = this.store.get(key);
        if (!entry) return -2;
        const remaining = entry.expiresAt - Date.now();
        return remaining <= 0 ? -2 : remaining;
    }
}
