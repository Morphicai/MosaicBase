import { lookup as dnsLookup } from "node:dns";
import { IncomingMessage, request as httpRequest, RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";

export type RemoteEndpointPolicyErrorCode = "SETUP_ENDPOINT_INVALID" | "SETUP_ENDPOINT_INSECURE"
    | "SETUP_ENDPOINT_BLOCKED" | "SETUP_ENDPOINT_REDIRECT_BLOCKED" | "SETUP_ENDPOINT_UNAVAILABLE";

/** Stable, non-sensitive failure: never carries an upstream body, credential or resolved-address payload. */
export class RemoteEndpointPolicyError extends Error {
    constructor(readonly code: RemoteEndpointPolicyErrorCode, readonly reason?: string) {
        super(code);
        this.name = "RemoteEndpointPolicyError";
    }
}

export type ResolvedAddress = { address: string; family: 4 | 6 };
export type EndpointLookup = (hostname: string) => Promise<ResolvedAddress[]>;

/** One deployment-owned grant for a non-standard port on one exact instance hostname. */
export interface RemoteEndpointPortGrant {
    host: string;
    port: number;
}

export interface RemoteEndpointPolicyInput {
    /** Deployment-owned allowlist of private ranges. Never derived from caller or Agent options. */
    allowedCidrs?: string[];
    /** Deployment-owned per-instance non-standard port grants. Never derived from caller or Agent options. */
    allowedPorts?: readonly RemoteEndpointPortGrant[];
    /** Development-only: permit plain HTTP plus loopback/private targets. Rejected under NODE_ENV=production. */
    developmentHttp?: boolean;
    lookup?: EndpointLookup;
    timeoutMs?: number;
    maxBodyBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_BASE_URL_LENGTH = 255;
const MAX_URL_LENGTH = 2048;

export type AddressClass = "public" | "private" | "loopback" | "link-local" | "multicast" | "unspecified" | "reserved";

/**
 * Shared network boundary for repository-provider and Target onboarding (design D6).
 *
 * The policy is owned by the deployment and injected into Core; it is never part of a
 * descriptor options schema, so an Agent cannot switch it off. Every request re-validates
 * the URL, resolves the host itself and connects to the address it validated, which closes
 * the DNS rebinding window between the check and the actual connection. Non-standard ports
 * stay denied unless the deployment grants that exact hostname and port; a grant never
 * relaxes the scheme, TLS, address or DNS checks, and those checks never open a port.
 */
export class RemoteEndpointPolicy {
    readonly allowedCidrs: readonly string[];
    readonly allowedPorts: readonly RemoteEndpointPortGrant[];
    readonly developmentHttp: boolean;
    private readonly lookupFn: EndpointLookup;
    private readonly timeoutMs: number;
    private readonly maxBodyBytes: number;

    constructor(input: RemoteEndpointPolicyInput = {}) {
        if (input.developmentHttp && process.env.NODE_ENV === "production")
            throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_INSECURE", "DEVELOPMENT_HTTP_IN_PRODUCTION");
        this.allowedCidrs = Object.freeze([...(input.allowedCidrs ?? [])]);
        for (const cidr of this.allowedCidrs) if (!parseCidr(cidr)) throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_INVALID", "INVALID_ALLOWED_CIDR");
        this.allowedPorts = Object.freeze([...(input.allowedPorts ?? [])].map(grant => {
            if (!grant || typeof grant.host !== "string" || !Number.isInteger(grant.port) || grant.port < 1 || grant.port > 65535)
                throw invalid("INVALID_ALLOWED_PORT");
            return Object.freeze({ host: normalizeGrantedHost(grant.host), port: grant.port });
        }));
        this.developmentHttp = input.developmentHttp === true;
        this.lookupFn = input.lookup ?? defaultLookup;
        this.timeoutMs = positiveInteger(input.timeoutMs, DEFAULT_TIMEOUT_MS);
        this.maxBodyBytes = positiveInteger(input.maxBodyBytes, DEFAULT_MAX_BODY_BYTES);
    }

    /** Canonical `scheme://host[:port]/path` form. Rejects userinfo, query, fragment, control characters. */
    normalizeBaseUrl(input: string): string {
        if (typeof input !== "string" || !input.length || input.length > MAX_BASE_URL_LENGTH) throw invalid("INVALID_BASE_URL");
        if (/[\\\x00-\x1f\x7f\s]/.test(input)) throw invalid("INVALID_BASE_URL");
        let url: URL;
        try { url = new URL(input); } catch { throw invalid("INVALID_BASE_URL"); }
        if (url.protocol !== "https:" && url.protocol !== "http:") throw invalid("UNSUPPORTED_SCHEME");
        if (url.username || url.password || url.search || url.hash) throw invalid("BASE_URL_DECORATION");
        if (!url.hostname) throw invalid("INVALID_BASE_URL");
        this.assertPortAllowed(url);
        return url.origin + url.pathname.replace(/\/+$/, "");
    }

    /** Request-level static validation. Query strings are legitimate for API calls; fragments never are. */
    assertRequestUrl(url: URL): void {
        if (url.protocol !== "https:" && url.protocol !== "http:") throw invalid("UNSUPPORTED_SCHEME");
        if (url.username || url.password || url.hash) throw invalid("URL_DECORATION");
        if (url.href.length > MAX_URL_LENGTH || /[\\\x00-\x1f\x7f]/.test(url.href)) throw invalid("INVALID_URL");
        this.assertPortAllowed(url);
        if (url.protocol === "http:" && !this.developmentHttp) throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_INSECURE", "PLAIN_HTTP");
        const literal = parseIpAddress(url.hostname.replace(/^\[|\]$/g, ""));
        if (literal) this.assertAddress(literal.address);
    }

    /**
     * Non-standard ports are denied by default. The deployment must grant the exact
     * `hostname:port` pair, so a grant for one instance never opens another host or port.
     * This check is independent of the scheme, address and DNS checks around it.
     */
    private assertPortAllowed(url: URL): void {
        const secure = url.protocol === "https:";
        const port = url.port ? Number(url.port) : secure ? 443 : 80;
        if (port === (secure ? 443 : 80)) return;
        const host = stripDnsTrailingDot(url.hostname);
        if (this.allowedPorts.some(grant => grant.port === port && grant.host === host)) return;
        throw blocked("NON_STANDARD_PORT");
    }

    /** Fails unless every address the host currently resolves to is permitted. */
    async assertHostnameResolves(hostname: string): Promise<ResolvedAddress> {
        const bare = hostname.replace(/^\[|\]$/g, "").split("%")[0]!;
        const literal = parseIpAddress(bare);
        if (literal) { this.assertAddress(literal.address); return literal; }
        let rows: ResolvedAddress[];
        try { rows = await this.lookupFn(bare); } catch { throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "DNS_FAILED"); }
        if (!Array.isArray(rows) || !rows.length) throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "DNS_EMPTY");
        for (const row of rows) this.assertAddress(row.address);
        return rows[0]!;
    }

    assertAddress(address: string): void {
        const parsed = parseIpAddress(address);
        if (!parsed) throw blocked("UNPARSEABLE_ADDRESS");
        const classOf = classify(parsed.bytes);
        if (classOf === "public") return;
        if (classOf === "private") {
            if (this.developmentHttp || this.allowedCidrs.some(cidr => cidrMatches(cidr, parsed.bytes))) return;
            throw blocked("PRIVATE_ADDRESS");
        }
        // link-local (including cloud metadata), loopback, multicast, unspecified and reserved
        // ranges are never allowlisted: only the development HTTP exception admits loopback.
        if (classOf === "loopback" && this.developmentHttp) return;
        throw blocked(classOf.toUpperCase().replace("-", "_") + "_ADDRESS");
    }

    /** fetch-compatible transport used by every onboarding provider call. Never follows a redirect. */
    fetch: typeof globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL(input.url);
        if (init?.redirect && init.redirect !== "error" && init.redirect !== "manual")
            throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_REDIRECT_BLOCKED");
        this.assertRequestUrl(url);
        const resolved = await this.assertHostnameResolves(url.hostname);
        return this.connect(url, resolved, init ?? {});
    };

    private async connect(url: URL, resolved: ResolvedAddress, init: RequestInit): Promise<Response> {
        const secure = url.protocol === "https:";
        const port = url.port ? Number(url.port) : secure ? 443 : 80;
        const headers: Record<string, string> = { host: url.host };
        new Headers(init.headers ?? undefined).forEach((value, key) => { headers[key.toLowerCase()] = value; });
        // One fixed identifier for the deployment: callers cannot replace or blank it.
        headers["user-agent"] = "Mosaic-Base";
        const body = init.body === undefined ? undefined : typeof init.body === "string" ? init.body
            : init.body instanceof Uint8Array ? Buffer.from(init.body) : Buffer.from(String(init.body));
        if (body !== undefined && !("content-length" in headers)) headers["content-length"] = String(body.length);
        const hostnameIsLiteral = !!parseIpAddress(url.hostname.replace(/^\[|\]$/g, ""));
        const options: RequestOptions = {
            protocol: url.protocol, host: resolved.address, port, method: init.method ?? "GET",
            path: url.pathname + url.search, headers, ...(secure && !hostnameIsLiteral ? { servername: url.hostname } : {}),
            ...(secure ? { rejectUnauthorized: true, minVersion: "TLSv1.2" } : {}),
            timeout: this.timeoutMs,
        };
        const signal = init.signal ?? null;
        if (signal?.aborted) throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "ABORTED");
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
            const request = secure ? httpsRequest(options, resolve) : httpRequest(options, resolve);
            const fail = (error: Error) => { request.destroy(); reject(error); };
            request.on("error", fail);
            request.on("timeout", () => fail(new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "TIMEOUT")));
            signal?.addEventListener("abort", () => fail(new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "ABORTED")), { once: true });
            request.on("socket", socket => {
                // Re-check the peer the socket actually reached: this is the per-connection half of the policy.
                socket.once("connect", () => assertPeer(socket.remoteAddress));
                const policy = this;
                function assertPeer(remote: string | undefined) {
                    if (!remote) return;
                    try { policy.assertAddress(remote); }
                    catch (error) { socket.destroy(); reject(error); }
                }
            });
            if (body !== undefined) request.write(body);
            request.end();
        });
        if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400) {
            response.destroy();
            throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_REDIRECT_BLOCKED");
        }
        return toFetchResponse(response, this.maxBodyBytes);
    }
}

export const REMOTE_ENDPOINT_POLICY = Symbol("REMOTE_ENDPOINT_POLICY");

/** Deployment policy assembled from protected environment configuration only. */
export function remoteEndpointPolicyFromEnvironment(env: NodeJS.ProcessEnv = process.env): RemoteEndpointPolicy {
    const allowedCidrs = (env.REMOTE_ENDPOINT_ALLOWED_CIDRS ?? "").split(",").map(item => item.trim()).filter(Boolean);
    const allowedPorts = (env.REMOTE_ENDPOINT_ALLOWED_PORTS ?? "").split(",").map(item => item.trim()).filter(Boolean).map(item => {
        const match = /^(\[[^\]]+\]|[^:\s]+):([0-9]{1,5})$/.exec(item);
        if (!match) throw invalid("INVALID_ALLOWED_PORT");
        return { host: match[1]!, port: Number(match[2]) };
    });
    return new RemoteEndpointPolicy({ allowedCidrs, allowedPorts, developmentHttp: env.REMOTE_ENDPOINT_DEVELOPMENT_HTTP === "true" });
}

export const defaultRemoteEndpointPolicy = new RemoteEndpointPolicy();

/** Canonical hostname for an exact port grant: lowercase DNS name, or a bracketed literal IP. */
function normalizeGrantedHost(host: string): string {
    if (typeof host !== "string" || !host.length || host.length > 253) throw invalid("INVALID_ALLOWED_PORT");
    const bracketed = host.startsWith("[") && host.endsWith("]");
    const bare = bracketed ? host.slice(1, -1) : host;
    if (!bare || /[\s\x00-\x1f\x7f]/.test(bare) || (!bracketed && /[:/?#@\\\[\]]/.test(bare)))
        throw invalid("INVALID_ALLOWED_PORT");
    const literal = parseIpAddress(bare);
    if (bracketed && (!literal || literal.family !== 6)) throw invalid("INVALID_ALLOWED_PORT");
    // Canonicalize through the URL parser so a grant matches the hostname form a request URL produces.
    try { return stripDnsTrailingDot(new URL(`https://${literal ? (literal.family === 6 ? `[${literal.address}]` : literal.address) : bare}`).hostname); }
    catch { throw invalid("INVALID_ALLOWED_PORT"); }
}

/** `git.example.com.` and `git.example.com` name the same DNS instance. */
function stripDnsTrailingDot(hostname: string): string {
    return hostname.length > 1 && hostname.endsWith(".") && !hostname.endsWith("..") ? hostname.slice(0, -1) : hostname;
}

async function defaultLookup(hostname: string): Promise<ResolvedAddress[]> {
    return new Promise((resolve, reject) => {
        dnsLookup(hostname, { all: true, verbatim: true }, (error, rows) => {
            if (error) { reject(error); return; }
            resolve(rows.map(row => ({ address: row.address, family: row.family as 4 | 6 })));
        });
    });
}

function positiveInteger(value: number | undefined, fallback: number): number {
    return Number.isSafeInteger(value) && value! > 0 && value! <= 60_000 ? value! : fallback;
}

function invalid(reason: string): RemoteEndpointPolicyError {
    return new RemoteEndpointPolicyError("SETUP_ENDPOINT_INVALID", reason);
}
function blocked(reason: string): RemoteEndpointPolicyError {
    return new RemoteEndpointPolicyError("SETUP_ENDPOINT_BLOCKED", reason);
}

/** Classifies a 16-byte normalized address (IPv4 lives in the last four bytes of a v4-mapped form). */
function classify(bytes: number[]): AddressClass {
    // Unwrap IPv4 transition forms first so an embedded private or metadata address cannot hide behind them.
    const isNat64 = bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b
        && bytes.slice(4, 12).every(byte => byte === 0);
    const isSixToFour = bytes[0] === 0x20 && bytes[1] === 0x02;
    if (isNat64) return classify([...Array(10).fill(0), 0xff, 0xff, ...bytes.slice(12)]);
    if (isSixToFour) return classify([...Array(10).fill(0), 0xff, 0xff, ...bytes.slice(2, 6)]);
    const v4 = isV4(bytes) ? bytes.slice(12) : null;
    if (v4) {
        const [a, b] = v4 as number[];
        if (a === 0) return "unspecified";
        if (a === 10) return "private";
        if (a === 100 && b! >= 64 && b! <= 127) return "private";
        if (a === 127) return "loopback";
        if (a === 169 && b === 254) return "link-local";
        if (a === 172 && b! >= 16 && b! <= 31) return "private";
        if (a === 192 && b === 168) return "private";
        if (a === 192 && b === 0) return "reserved";
        if (a === 192 && b === 88 && v4[2] === 99) return "reserved";
        if (a === 198 && (b === 18 || b === 19)) return "reserved";
        if (a === 198 && b === 51 && v4[2] === 100) return "reserved";
        if (a === 203 && b === 0 && v4[2] === 113) return "reserved";
        if (a! >= 224 && a! <= 239) return "multicast";
        if (a! >= 240) return "reserved";
        return "public";
    }
    const allZeroPrefix = bytes.slice(0, 15).every(byte => byte === 0);
    if (allZeroPrefix && bytes[15] === 0) return "unspecified";
    if (allZeroPrefix && bytes[15] === 1) return "loopback";
    if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2]! <= 0x01) return "reserved";
    if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return "reserved";
    if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return "public";
    if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 6).every(byte => byte === 0)) return "reserved";
    if ((bytes[0]! & 0xfe) === 0xfc) return "private";
    if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return "link-local";
    if (bytes[0] === 0xff) return "multicast";
    if (bytes[0] === 0x20 && bytes[1] === 0x02) return "public";
    return "public";
}

function isV4(bytes: number[]): boolean {
    return bytes.length === 16 && bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
}

/** Parses IPv4, IPv6 and v4-mapped forms into 16 normalized bytes. Returns null for hostnames. */
export function parseIpAddress(value: string): { address: string; family: 4 | 6; bytes: number[] } | null {
    if (typeof value !== "string" || !value.length) return null;
    const bare = value.replace(/^\[|\]$/g, "").split("%")[0]!;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) {
        const parts = bare.split(".").map(Number);
        if (parts.some(part => part > 255)) return null;
        return { address: bare, family: 4, bytes: [...Array(10).fill(0), 0xff, 0xff, ...parts] };
    }
    if (!bare.includes(":")) return null;
    const halves = bare.split("::");
    if (halves.length > 2) return null;
    const head = halves[0] ? halves[0].split(":") : [];
    const tail = halves.length === 2 ? (halves[1] ? halves[1].split(":") : []) : [];
    const groups = [...head, ...tail];
    const embedded = groups[groups.length - 1]?.includes(".") ? groups.pop()! : null;
    const parsed = groups.map(parseIpv6Group);
    if (parsed.some(part => part === null)) return null;
    const byteGroups: number[] = [];
    for (const part of parsed as number[]) { byteGroups.push(part >> 8, part & 0xff); }
    if (embedded) {
        const v4 = parseIpAddress(embedded);
        if (!v4) return null;
        byteGroups.push(...v4.bytes.slice(12));
    }
    const fill = 16 - byteGroups.length;
    if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
    const bytes = halves.length === 2
        ? [...byteGroups.slice(0, head.length * 2), ...Array(fill).fill(0), ...byteGroups.slice(head.length * 2)]
        : byteGroups;
    if (bytes.length !== 16) return null;
    return { address: bare, family: 6, bytes };
}

function parseIpv6Group(value: string): number | null {
    if (!/^[0-9a-fA-F]{1,4}$/.test(value)) return null;
    return parseInt(value, 16);
}

function parseCidr(value: string): { bytes: number[]; bits: number; family: 4 | 6 } | null {
    const [rawAddress, rawBits, ...rest] = value.split("/");
    if (rest.length || rawBits === undefined || !/^\d{1,3}$/.test(rawBits)) return null;
    const bits = Number(rawBits);
    const parsed = parseIpAddress(rawAddress!);
    if (!parsed || bits < 0 || bits > (parsed.family === 4 ? 32 : 128)) return null;
    return { bytes: parsed.bytes, bits: parsed.family === 4 ? bits + 96 : bits, family: parsed.family };
}

function cidrMatches(cidr: string, bytes: number[]): boolean {
    const parsed = parseCidr(cidr);
    if (!parsed || parsed.family !== (isV4(bytes) ? 4 : 6)) return false;
    const fullBytes = Math.floor(parsed.bits / 8);
    const remainder = parsed.bits % 8;
    for (let index = 0; index < fullBytes; index++) if (bytes[index] !== parsed.bytes[index]) return false;
    if (remainder) {
        const mask = (0xff << (8 - remainder)) & 0xff;
        if ((bytes[fullBytes]! & mask) !== (parsed.bytes[fullBytes]! & mask)) return false;
    }
    return true;
}

function toFetchResponse(response: IncomingMessage, maxBodyBytes: number): Response {
    const headers = new Headers();
    for (const [key, value] of Object.entries(response.headers)) {
        if (value === undefined) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
    }
    const status = response.statusCode ?? 200;
    if (status < 200 || status > 599) { response.destroy(); throw new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "INVALID_STATUS"); }
    if (status === 204 || status === 205 || status === 304) { response.resume(); return new Response(null, { status, headers }); }
    let received = 0;
    let finished = false;
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            response.on("data", (chunk: Buffer) => {
                if (finished) return;
                received += chunk.length;
                if (received > maxBodyBytes) {
                    finished = true;
                    controller.error(new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "BODY_TOO_LARGE"));
                    response.destroy();
                    return;
                }
                controller.enqueue(new Uint8Array(chunk));
            });
            response.on("end", () => {
                if (finished) return;
                finished = true;
                controller.close();
            });
            response.on("error", () => {
                if (finished) return;
                finished = true;
                controller.error(new RemoteEndpointPolicyError("SETUP_ENDPOINT_UNAVAILABLE", "RESPONSE_FAILED"));
            });
        },
        cancel() {
            // Buffered IncomingMessage data can still be emitted after cancellation.
            finished = true;
            response.destroy();
        },
    });
    return new Response(stream, { status, headers });
}
