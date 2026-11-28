/**
 * 内存态的假 `/service/cache/*` 服务端，专供本包测试使用。
 *
 * 复刻的是 `mosaic-core` 里 `CacheServiceController` 的**行为契约**
 * （响应包 `{code,data,msg}`、TTL、序列化校验、按调用方身份隔离），不是它的
 * 实现——真实的鉴权（service token 签名校验、grants 现读服务目录）已经在
 * `service-grant.guard.spec.ts`/`cache-service.controller.spec.ts` 里验证过，
 * 这里只需要从 Bearer token 的 payload 里解出 `sub`（serviceKey）用于隔离，
 * 不做签名校验。
 */
interface StoredEntry {
    serialized: string;
    expiresAt: number;
}

interface Envelope<T> {
    code: number;
    data?: T;
    msg?: string;
}

function decodeServiceKey(token: string): string {
    const payloadB64 = token.split(".")[1];
    const json = Buffer.from(payloadB64, "base64url").toString("utf8");
    return (JSON.parse(json) as { sub: string }).sub;
}

function ok<T>(data: T): { status: number; body: Envelope<T> } {
    return { status: 200, body: { code: 200, data, msg: "ok" } };
}

function badRequest(msg: string): { status: number; body: Envelope<never> } {
    return { status: 400, body: { code: 400, msg } };
}

export class FakeCacheApiServer {
    /** 置为 false 模拟"网络不可达/服务挂了" */
    available = true;
    private readonly store = new Map<string, StoredEntry>();
    private readonly defaultTtlSeconds = 300;

    private scopedKey(serviceKey: string, namespace: string, key: string): string {
        return `${serviceKey}::${namespace}::${key}`;
    }

    async handle(path: string, token: string, body: any): Promise<{ status: number; body: unknown }> {
        const serviceKey = decodeServiceKey(token);

        switch (path) {
            case "get": {
                const k = this.scopedKey(serviceKey, body.namespace, body.key);
                const entry = this.store.get(k);
                if (!entry || Date.now() >= entry.expiresAt) {
                    this.store.delete(k);
                    return ok({ hit: false });
                }
                return ok({ hit: true, value: JSON.parse(entry.serialized) });
            }
            case "has": {
                const k = this.scopedKey(serviceKey, body.namespace, body.key);
                const entry = this.store.get(k);
                const exists = !!entry && Date.now() < entry.expiresAt;
                if (entry && !exists) this.store.delete(k);
                // 包一层对象，不是裸 boolean——照抄真实 CacheServiceController.has()
                // 的响应形状（`ResultData` 的 `data || null` 会把裸 `false` 坍缩成
                // `null`，这是本次真实端到端联调才挖出来的真实 bug，之前这个假服务端
                // 和 RemoteCacheService 两边各自犯了同一个错，单测互相对上所以一直是绿的）。
                return ok({ exists });
            }
            case "ttl": {
                const k = this.scopedKey(serviceKey, body.namespace, body.key);
                const entry = this.store.get(k);
                if (!entry) return ok({ exists: false });
                const remaining = entry.expiresAt - Date.now();
                if (remaining <= 0) {
                    this.store.delete(k);
                    return ok({ exists: false });
                }
                return ok({ exists: true, remainingSeconds: Math.ceil(remaining / 1000) });
            }
            case "set": {
                let serialized: string | undefined;
                try {
                    serialized = JSON.stringify(body.value);
                } catch {
                    return badRequest("value is not JSON-serializable");
                }
                if (serialized === undefined) return badRequest("value is undefined");
                const ttlSeconds = body.ttlSeconds ?? this.defaultTtlSeconds;
                const k = this.scopedKey(serviceKey, body.namespace, body.key);
                this.store.set(k, { serialized, expiresAt: Date.now() + ttlSeconds * 1000 });
                return ok(null);
            }
            case "set-many": {
                for (const entry of body.entries) {
                    const result = await this.handle("set", token, entry);
                    if (result.status !== 200) return result;
                }
                return ok(null);
            }
            case "delete": {
                const k = this.scopedKey(serviceKey, body.namespace, body.key);
                this.store.delete(k);
                return ok(null);
            }
            default:
                return { status: 404, body: { code: 404, msg: "not found" } };
        }
    }
}

/** 把 `globalThis.fetch` 换成打到 `server` 的假实现，返回一个还原函数 */
export function installMockFetch(server: FakeCacheApiServer): () => void {
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        if (!server.available) {
            throw new TypeError("fetch failed: simulated network unavailability");
        }
        const path = url.toString().split("/service/cache/")[1];
        const headers = init.headers as Record<string, string>;
        const token = headers.Authorization.replace(/^Bearer /, "");
        const body = JSON.parse(init.body as string);
        const { status, body: responseBody } = await server.handle(path, token, body);
        return new Response(JSON.stringify(responseBody), { status });
    }) as typeof fetch;
    return () => {
        globalThis.fetch = original;
    };
}
