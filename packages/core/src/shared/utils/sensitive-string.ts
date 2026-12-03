import { inspect } from "node:util";

export const REDACTED = "[REDACTED]";

/**
 * 平台内部解析出的密钥明文。默认字符串化、JSON 序列化、模板拼接和 console/inspect
 * 均输出 `[REDACTED]`；只有显式 `reveal()` 才给出明文，让"误打印"在机制上不泄露。
 * 这不是访问控制：拿到实例的代码仍然可以 reveal()，因此只交给需要调用第三方的内部模块。
 */
export class SensitiveString {
    #value: string;

    constructor(value: string) {
        if (typeof value !== "string") throw new TypeError("SensitiveString requires a string");
        this.#value = value;
    }

    /** 显式取值。只在组装供应商请求或环境变量前调用。 */
    reveal(): string {
        return this.#value;
    }

    toString(): string {
        return REDACTED;
    }

    toJSON(): string {
        return REDACTED;
    }

    [Symbol.toPrimitive](): string {
        return REDACTED;
    }

    [inspect.custom](): string {
        return REDACTED;
    }
}

export function isSensitiveString(value: unknown): value is SensitiveString {
    return value instanceof SensitiveString;
}
