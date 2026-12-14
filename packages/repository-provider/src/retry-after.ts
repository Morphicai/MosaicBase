export const MAX_RETRY_AFTER_SECONDS = 300;

/** Converts a Retry-After delta or IMF-fixdate to a bounded number of seconds. */
export function retryAfterSeconds(value: unknown, now = Date.now()): number | undefined {
    let seconds: number;
    if (typeof value === "number") seconds = value;
    else if (typeof value !== "string" || value.length > 64) return undefined;
    else if (/^\d+$/.test(value)) seconds = Number(value);
    else if (/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) {
        const timestamp = Date.parse(value);
        if (new Date(timestamp).toUTCString() !== value) return undefined;
        seconds = (timestamp - now) / 1000;
    } else return undefined;
    if (!Number.isFinite(seconds)) return undefined;
    return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.ceil(seconds)));
}
