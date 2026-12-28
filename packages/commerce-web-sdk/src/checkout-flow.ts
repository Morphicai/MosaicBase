import type {
    CheckoutCreateResult,
    CheckoutHandoff,
    CheckoutOperation,
    CheckoutPayAction,
    CheckoutPayPreference,
    CheckoutPayResult,
    CheckoutQuoteView,
    CheckoutSnapshot,
    CheckoutStartInput,
} from "@mosaic-base/commerce-contract";
import { isRestrictedCheckout } from "@mosaic-base/commerce-contract";
import type { BuyerQuoteInput } from "./index";
import { CommerceError } from "./index";

export interface CheckoutFlowState {
    readonly checkoutId: string;
    readonly revision: number;
    readonly expiresAt: string;
    readonly restricted: boolean;
    readonly snapshot: CheckoutSnapshot | null;
    readonly allowedOperations: CheckoutOperation[];
    readonly lastHandoff: CheckoutHandoff | null;
    readonly lastAction: CheckoutPayAction | null;
    readonly handoffBlockedUrl: string | null;
    readonly pendingVerification: boolean;
    readonly busy: boolean;
    readonly error: CommerceError | null;
}

export interface CheckoutAdapterExecutionResult {
    handoffBlocked?: { url: string };
    awaitingReturn?: boolean;
}

export interface CheckoutExecutionContext {
    readonly checkoutId: string;
    readonly snapshot: CheckoutSnapshot | null;
    readonly signal: AbortSignal;
    readonly onReturn: () => void;
    readonly completeMock?: () => Promise<CheckoutSnapshot>;
    readonly cancelMock?: () => Promise<CheckoutSnapshot>;
}

export interface CheckoutExecutionAdapter {
    readonly origin: string;
    execute(action: CheckoutPayAction, context: CheckoutExecutionContext): Promise<CheckoutAdapterExecutionResult | void>;
    dispose?(): void;
}

export interface CheckoutFlowHandoffOptions {
    host?: CheckoutExecutionAdapter;
    onReturn?: () => void;
    maxReturnPolls?: number;
    returnPollIntervalMs?: number;
}

export interface CheckoutFlowPayOptions extends CheckoutFlowHandoffOptions {
    host?: CheckoutExecutionAdapter;
    preference?: CheckoutPayPreference;
    retryOf?: string;
    onReturn?: () => void;
    maxReturnPolls?: number;
    returnPollIntervalMs?: number;
}

export interface CheckoutFlowTransport {
    request<T>(path: string, body?: object): Promise<T>;
    readonly signal: AbortSignal;
}

export type CheckoutValidationTarget =
    | CheckoutSnapshot
    | { checkoutId: string; order?: CheckoutSnapshot["order"] };

export function validateCheckoutPayAction(
    action: CheckoutPayAction,
    snapshot: CheckoutValidationTarget | null | undefined,
    browserOrigin: string,
    now = Date.now(),
): void {
    if (!action || !snapshot || action.checkoutId !== snapshot.checkoutId) {
        throw new CommerceError("checkout_unavailable");
    }
    if (!action.expiresAt || !(Date.parse(action.expiresAt) > now)) {
        throw new CommerceError("checkout_unavailable");
    }
    if (action.type === "handoff") {
        let url: URL;
        try { url = new URL(action.url); } catch { throw new CommerceError("checkout_unavailable"); }
        const loopback = url.origin === browserOrigin && url.protocol === "http:" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if ((url.protocol !== "https:" && !loopback) || url.username || url.password ||
            url.origin !== action.origin || url.search || url.hash || !url.pathname.endsWith("/" + action.checkoutId)) {
            throw new CommerceError("checkout_unavailable");
        }
        if (action.orderNo && snapshot.order && action.orderNo !== snapshot.order.orderNo) {
            throw new CommerceError("checkout_unavailable");
        }
        if (action.paymentId && snapshot.order?.payment && action.paymentId !== snapshot.order.payment.paymentId) {
            throw new CommerceError("checkout_unavailable");
        }
        return;
    }

    const order = snapshot.order;
    const payment = order?.payment;
    if (!order || !payment || order.status !== "pending" || payment.status !== "pending" || order.verification === "review" ||
        action.orderNo !== order.orderNo || action.paymentId !== payment.paymentId) {
        throw new CommerceError("checkout_unavailable");
    }
    if (action.type === "redirect") {
        let url: URL;
        try { url = new URL(action.url); } catch { throw new CommerceError("checkout_unavailable"); }
        if (url.protocol !== "https:" || url.username || url.password || url.origin !== action.origin) {
            throw new CommerceError("checkout_unavailable");
        }
        return;
    }
    if (action.type === "paddle") {
        if (!/^https:\/\//.test(browserOrigin) || action.origin !== browserOrigin ||
            !/^txn_[a-z0-9]{26}$/.test(action.transactionId) ||
            !["sandbox", "live"].includes(action.mode) ||
            action.mode !== payment.mode ||
            !action.clientToken.startsWith(action.mode === "sandbox" ? "test_" : "live_")) {
            throw new CommerceError("checkout_unavailable");
        }
        return;
    }
    if (action.type === "browser-mf") {
        if (action.origin !== browserOrigin || !/^app\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.payment$/.test(action.capabilityId) || !action.scope ||
            !action.context || !Number.isInteger(action.contractMajor) || action.contractMajor < 1) {
            throw new CommerceError("checkout_unavailable");
        }
        return;
    }
    if (action.type === "mock") {
        if (action.execution !== "manual" || payment.mode !== "mock" || action.origin !== browserOrigin) {
            throw new CommerceError("checkout_unavailable");
        }
        return;
    }
    throw new CommerceError("checkout_unavailable");
}

export class CheckoutFlow {
    private current: CheckoutFlowState;
    private readonly listeners = new Set<(state: CheckoutFlowState) => void>();
    private readonly controller = new AbortController();
    private readonly onParentAbort: () => void;
    private quoteSeq = 0;
    private quoteTail: Promise<void> | null = null;
    private refreshInFlight: Promise<CheckoutSnapshot> | null = null;
    private pollInFlight: Promise<void> | null = null;
    private pollRequestedAgain = false;
    private busyCount = 0;
    private activeAdapter: CheckoutExecutionAdapter | null = null;
    private disposed = false;

    constructor(private readonly transport: CheckoutFlowTransport, initial: CheckoutCreateResult) {
        this.current = this.stateFromResult(initial);
        this.onParentAbort = () => this.clearOnSessionChange();
        if (transport.signal.aborted) {
            this.clearOnSessionChange();
        } else {
            transport.signal.addEventListener("abort", this.onParentAbort, { once: true });
        }
    }

    get checkoutId(): string {
        return this.current.checkoutId;
    }

    get signal(): AbortSignal {
        return this.controller.signal;
    }

    snapshot(): CheckoutSnapshot | null {
        return this.current.snapshot;
    }

    state(): CheckoutFlowState {
        return this.current;
    }

    subscribe(listener: (state: CheckoutFlowState) => void): () => void {
        if (this.disposed) return () => undefined;
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    async read(): Promise<CheckoutSnapshot> {
        this.ensureActive();
        return this.runBusy(async () => {
            const snap = await this.transport.request<CheckoutSnapshot>(this.path());
            this.ensureActive();
            this.applySnapshot(snap);
            return snap;
        });
    }

    async quote(input: BuyerQuoteInput): Promise<CheckoutQuoteView> {
        this.ensureActive();
        const seq = ++this.quoteSeq;
        this.enterBusy();
        let busyReleased = false;
        const releaseBusy = (notify: boolean) => {
            if (busyReleased) return;
            busyReleased = true;
            this.busyCount = Math.max(0, this.busyCount - 1);
            if (notify && !this.disposed && !this.controller.signal.aborted) {
                this.update({ busy: this.busyCount > 0 });
            }
        };
        const run = async (): Promise<CheckoutQuoteView> => {
            try {
                this.ensureActive();
                if (seq !== this.quoteSeq) {
                    releaseBusy(true);
                    throw new CommerceError("quote_changed");
                }
                const expectedRevision = this.current.revision;
                const snap = await this.transport.request<CheckoutSnapshot>(this.path("/quote"), {
                    expectedRevision,
                    ...input,
                });
                if (this.disposed || this.transport.signal.aborted) {
                    throw new CommerceError("session_changed");
                }
                if (seq !== this.quoteSeq) {
                    if (snap.revision > this.current.revision) {
                        this.current = { ...this.current, revision: snap.revision, expiresAt: snap.expiresAt };
                    }
                    releaseBusy(true);
                    if (!snap.quote) throw new CommerceError("quote_changed");
                    return snap.quote;
                }
                releaseBusy(false);
                this.applySnapshot(snap, { busy: this.busyCount > 0 });
                if (!snap.quote) throw new CommerceError("quote_changed");
                return snap.quote;
            } catch (error) {
                releaseBusy(true);
                if (seq === this.quoteSeq && !this.disposed && !this.transport.signal.aborted) {
                    this.handleFlowError(error);
                }
                throw error;
            }
        };
        const prev = this.quoteTail;
        const task = prev ? prev.then(run, run) : run();
        const settled = task.then(() => undefined, () => undefined);
        this.quoteTail = settled;
        void settled.finally(() => {
            if (this.quoteTail === settled) this.quoteTail = null;
        });
        return task;
    }

    async confirm(quoteId: string): Promise<CheckoutSnapshot> {
        this.ensureActive();
        return this.runBusy(async () => {
            const snap = await this.transport.request<CheckoutSnapshot>(this.path("/confirm"), {
                expectedRevision: this.current.revision,
                quoteId,
            });
            this.ensureActive();
            this.applySnapshot(snap);
            return snap;
        });
    }

    async handoff(options: CheckoutFlowHandoffOptions = {}): Promise<CheckoutHandoff> {
        this.ensureActive();
        return this.runBusy(async () => {
            const link = await this.transport.request<CheckoutHandoff>(this.path("/handoff"), {
                expectedRevision: this.current.revision,
            });
            this.ensureActive();
            const action: CheckoutPayAction = {
                type: "handoff",
                checkoutId: link.checkoutId,
                url: link.url,
                origin: link.origin,
                expiresAt: link.expiresAt,
                ...(this.current.snapshot?.order ? {
                    orderNo: this.current.snapshot.order.orderNo,
                    ...(this.current.snapshot.order.payment ? { paymentId: this.current.snapshot.order.payment.paymentId } : {}),
                } : {}),
            };
            this.update({
                revision: link.revision,
                expiresAt: link.expiresAt,
                lastHandoff: link,
                lastAction: action,
                handoffBlockedUrl: null,
                error: null,
            });
            if (options.host) {
                await this.executeWithHost(action, this.current.snapshot, options);
            }
            return link;
        });
    }

    /** Opens an existing unexpired handoff URL in the current tab when popup opening was blocked. */
    continueHandoffInCurrentTab(options: { origin?: string; assign?: (url: string) => void } = {}): string {
        this.ensureActive();
        const handoffAction = this.current.lastAction?.type === "handoff"
            ? this.current.lastAction
            : this.current.lastHandoff
                ? {
                    type: "handoff" as const,
                    checkoutId: this.current.lastHandoff.checkoutId,
                    url: this.current.lastHandoff.url,
                    origin: this.current.lastHandoff.origin,
                    expiresAt: this.current.lastHandoff.expiresAt,
                    ...(this.current.snapshot?.order ? {
                        orderNo: this.current.snapshot.order.orderNo,
                        ...(this.current.snapshot.order.payment ? { paymentId: this.current.snapshot.order.payment.paymentId } : {}),
                    } : {}),
                }
                : null;
        if (!handoffAction) {
            const error = new CommerceError("checkout_unavailable");
            this.update({ handoffBlockedUrl: null, error });
            throw error;
        }
        if (!(Date.parse(handoffAction.expiresAt) > Date.now())) {
            const error = new CommerceError("checkout_expired");
            this.update({ handoffBlockedUrl: null, error });
            throw error;
        }
        const origin = options.origin ?? (typeof location !== "undefined" ? location.origin : "");
        if (!origin) {
            const error = new CommerceError("checkout_unavailable");
            this.update({ handoffBlockedUrl: null, error });
            throw error;
        }
        validateCheckoutPayAction(handoffAction, this.current.snapshot ?? { checkoutId: this.current.checkoutId }, origin);
        if (typeof location !== "undefined") {
            const target = new URL(handoffAction.url);
            if (target.origin === origin && target.pathname.replace(/\/$/, "") === location.pathname.replace(/\/$/, "")) {
                const error = new CommerceError("checkout_unavailable");
                this.update({ handoffBlockedUrl: null, error });
                throw error;
            }
        }
        this.update({ handoffBlockedUrl: null, pendingVerification: true, error: null });
        const assign = options.assign ?? ((url: string) => { location.assign(url); });
        assign(handoffAction.url);
        return handoffAction.url;
    }

    async pay(options: CheckoutFlowPayOptions = {}): Promise<CheckoutPayResult> {
        this.ensureActive();
        return this.runBusy(async () => {
            const result = await this.transport.request<CheckoutPayResult>(this.path("/pay"), {
                expectedRevision: this.current.revision,
                ...(options.preference ? { preference: options.preference } : {}),
                ...(options.retryOf ? { retryOf: options.retryOf } : {}),
            });
            this.ensureActive();
            this.applySnapshot(result.snapshot, { lastAction: result.action, handoffBlockedUrl: null });
            if (
                options.host &&
                result.action &&
                this.current.snapshot === result.snapshot &&
                !this.isTerminalPhase(this.current.snapshot?.phase)
            ) {
                await this.executeWithHost(result.action, result.snapshot, options);
            }
            return result;
        });
    }

    async refresh(): Promise<CheckoutSnapshot> {
        this.ensureActive();
        if (this.refreshInFlight) return this.refreshInFlight;
        const work = this.runBusy(async () => {
            const snap = await this.transport.request<CheckoutSnapshot>(this.path("/refresh"), {});
            this.ensureActive();
            const settled = this.isTerminalPhase(snap.phase);
            this.applySnapshot(snap, {
                pendingVerification: settled ? false : this.current.pendingVerification,
            });
            return snap;
        }).finally(() => {
            this.refreshInFlight = null;
        });
        this.refreshInFlight = work;
        return work;
    }

    async complete(paymentId: string): Promise<CheckoutSnapshot> {
        this.ensureActive();
        return this.runBusy(async () => {
            const snap = await this.transport.request<CheckoutSnapshot>(this.path("/complete"), {
                expectedRevision: this.current.revision,
                paymentId,
            });
            this.ensureActive();
            this.applySnapshot(snap, { lastAction: null, pendingVerification: false });
            return snap;
        });
    }

    async cancel(paymentId: string): Promise<CheckoutSnapshot> {
        this.ensureActive();
        return this.runBusy(async () => {
            const snap = await this.transport.request<CheckoutSnapshot>(this.path("/cancel"), {
                expectedRevision: this.current.revision,
                paymentId,
            });
            this.ensureActive();
            this.applySnapshot(snap, { lastAction: null, pendingVerification: false });
            return snap;
        });
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.transport.signal.removeEventListener("abort", this.onParentAbort);
        this.controller.abort();
        this.activeAdapter?.dispose?.();
        this.activeAdapter = null;
        this.listeners.clear();
    }

    private async pollAfterReturn(maxPolls: number, intervalMs: number, useReadOnly = false): Promise<void> {
        if (this.pollInFlight) {
            this.pollRequestedAgain = true;
            return this.pollInFlight;
        }
        const work = (async () => {
            const attempts = Math.max(1, maxPolls);
            for (let wave = 0; wave < 2; wave++) {
                this.pollRequestedAgain = false;
                for (let index = 0; index < attempts; index++) {
                    if (this.disposed || this.controller.signal.aborted) return;
                    try {
                        const snap = useReadOnly ? await this.read() : await this.refresh();
                        if (this.isTerminalPhase(snap.phase)) {
                            return;
                        }
                    } catch {
                        if (this.disposed || this.controller.signal.aborted) return;
                        if (!["sign_in", "forbidden", "not_found"].includes(this.current.error?.code ?? "")) {
                            this.update({ pendingVerification: true });
                        }
                        return;
                    }
                    if (index + 1 < attempts && intervalMs > 0) {
                        await new Promise<void>(resolve => {
                            const onAbort = () => { clearTimeout(timer); resolve(); };
                            const timer = setTimeout(() => {
                                this.controller.signal.removeEventListener("abort", onAbort);
                                resolve();
                            }, intervalMs);
                            this.controller.signal.addEventListener("abort", onAbort, { once: true });
                        });
                    }
                }
                if (!this.pollRequestedAgain) break;
            }
            if (!this.disposed && !this.controller.signal.aborted && !this.isTerminalPhase(this.current.snapshot?.phase)) {
                this.update({ pendingVerification: true });
            }
        })().finally(() => {
            this.pollRequestedAgain = false;
            this.pollInFlight = null;
        });
        this.pollInFlight = work;
        return work;
    }

    private async executeWithHost(
        action: CheckoutPayAction,
        snapshot: CheckoutSnapshot | null,
        options: CheckoutFlowHandoffOptions,
    ): Promise<void> {
        const host = options.host!;
        validateCheckoutPayAction(action, snapshot ?? { checkoutId: this.current.checkoutId }, host.origin);
        this.activeAdapter?.dispose?.();
        this.activeAdapter = host;
        const maxPolls = options.maxReturnPolls ?? 6;
        const intervalMs = options.returnPollIntervalMs ?? 750;
        const onReturn = () => {
            if (this.disposed || this.controller.signal.aborted) return;
            const phase = this.current.snapshot?.phase;
            if (this.isTerminalPhase(phase)) {
                this.activeAdapter?.dispose?.();
                this.activeAdapter = null;
                return;
            }
            const canRefresh = !this.current.restricted && this.current.allowedOperations.includes("refresh");
            const canRead = !this.current.restricted;
            if (!canRefresh && !canRead) {
                this.update({ pendingVerification: true });
                options.onReturn?.();
                return;
            }
            void this.pollAfterReturn(maxPolls, intervalMs, !canRefresh).finally(() => {
                if (!this.disposed && !this.controller.signal.aborted) {
                    options.onReturn?.();
                }
            });
        };
        const mockPaymentId = action.type === "mock" ? action.paymentId : "";
        const execResult = await host.execute(action, {
            checkoutId: this.current.checkoutId,
            snapshot,
            signal: this.controller.signal,
            onReturn,
            ...(action.type === "mock" ? {
                completeMock: () => this.complete(mockPaymentId),
                cancelMock: () => this.cancel(mockPaymentId),
            } : {}),
        });
        if (this.disposed || this.controller.signal.aborted) return;
        if (this.isTerminalPhase(this.current.snapshot?.phase)) return;
        if (execResult?.handoffBlocked?.url) {
            this.update({ handoffBlockedUrl: execResult.handoffBlocked.url, pendingVerification: true });
        } else if (execResult?.awaitingReturn) {
            this.update({ pendingVerification: true });
        }
    }

    private clearOnSessionChange(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.controller.abort();
        this.activeAdapter?.dispose?.();
        this.activeAdapter = null;
        this.current = {
            checkoutId: this.current.checkoutId,
            revision: this.current.revision,
            expiresAt: this.current.expiresAt,
            restricted: true,
            snapshot: null,
            allowedOperations: [],
            lastHandoff: null,
            lastAction: null,
            handoffBlockedUrl: null,
            pendingVerification: false,
            busy: false,
            error: new CommerceError("session_changed"),
        };
        for (const listener of [...this.listeners]) {
            try { listener(this.current); } catch {}
        }
        this.listeners.clear();
    }

    private stateFromResult(result: CheckoutCreateResult): CheckoutFlowState {
        if (isRestrictedCheckout(result)) {
            return {
                checkoutId: result.checkoutId,
                revision: result.revision,
                expiresAt: result.expiresAt,
                restricted: true,
                snapshot: null,
                allowedOperations: [...result.allowedOperations],
                lastHandoff: null,
                lastAction: null,
                handoffBlockedUrl: null,
                pendingVerification: false,
                busy: false,
                error: null,
            };
        }
        return {
            checkoutId: result.checkoutId,
            revision: result.revision,
            expiresAt: result.expiresAt,
            restricted: false,
            snapshot: result,
            allowedOperations: [...result.allowedOperations],
            lastHandoff: null,
            lastAction: null,
            handoffBlockedUrl: null,
            pendingVerification: false,
            busy: false,
            error: null,
        };
    }

    private applySnapshot(snap: CheckoutSnapshot, extra: Partial<CheckoutFlowState> = {}): void {
        const existing = this.current.snapshot;
        const flushBusyOnly = () => {
            if (extra.busy !== undefined) this.update({ busy: extra.busy });
        };
        if (existing) {
            if (snap.revision < this.current.revision) {
                flushBusyOnly();
                return;
            }
            if (existing.phase === "paid" && snap.phase !== "paid") {
                flushBusyOnly();
                return;
            }
            if (
                existing.phase === "failed" &&
                existing.order?.payment?.paymentId &&
                existing.order.payment.paymentId === snap.order?.payment?.paymentId &&
                snap.phase === "awaitingBuyer"
            ) {
                flushBusyOnly();
                return;
            }
        }
        const terminal = this.isTerminalPhase(snap.phase);
        if (terminal) {
            this.activeAdapter?.dispose?.();
            this.activeAdapter = null;
        }
        this.update({
            revision: snap.revision,
            expiresAt: snap.expiresAt,
            restricted: false,
            snapshot: snap,
            allowedOperations: [...snap.allowedOperations],
            error: null,
            ...(terminal ? { handoffBlockedUrl: null, lastAction: null, pendingVerification: false } : {}),
            ...extra,
        });
    }

    private isTerminalPhase(phase: CheckoutSnapshot["phase"] | undefined): boolean {
        return phase === "paid" || phase === "failed" || phase === "review";
    }

    private handleFlowError(error: unknown): void {
        const commerceError = this.asCommerceError(error);
        if (
            commerceError.code === "sign_in" ||
            commerceError.code === "forbidden" ||
            commerceError.code === "not_found"
        ) {
            this.activeAdapter?.dispose?.();
            this.activeAdapter = null;
            this.update({
                restricted: true,
                snapshot: null,
                allowedOperations: [],
                lastHandoff: null,
                lastAction: null,
                handoffBlockedUrl: null,
                pendingVerification: false,
                error: commerceError,
            });
            return;
        }
        this.update({ error: commerceError });
    }

    private enterBusy(): void {
        this.busyCount += 1;
        this.update({ busy: true, error: null });
    }

    private leaveBusy(): void {
        this.busyCount = Math.max(0, this.busyCount - 1);
        if (!this.disposed && !this.controller.signal.aborted) {
            this.update({ busy: this.busyCount > 0 });
        }
    }

    private async runBusy<T>(work: () => Promise<T>): Promise<T> {
        this.enterBusy();
        try {
            const value = await work();
            this.leaveBusy();
            return value;
        } catch (error) {
            this.leaveBusy();
            if (!this.disposed && !this.controller.signal.aborted) {
                this.handleFlowError(error);
            }
            throw error;
        }
    }

    private update(patch: Partial<CheckoutFlowState>): void {
        this.current = { ...this.current, ...patch };
        for (const listener of [...this.listeners]) {
            try { listener(this.current); } catch {}
        }
    }

    private path(suffix = ""): string {
        return `/${encodeURIComponent(this.current.checkoutId)}${suffix}`;
    }

    private ensureActive(): void {
        if (this.disposed || this.transport.signal.aborted) {
            throw new CommerceError("session_changed");
        }
    }

    private asCommerceError(error: unknown): CommerceError {
        return error instanceof CommerceError ? error : new CommerceError("transport");
    }
}

export interface StoredCheckoutIntent {
    checkoutId?: string;
    productCode: string;
    requestId: string;
}

export interface CheckoutStorage {
    read(): StoredCheckoutIntent | null;
    save(intent: StoredCheckoutIntent): void;
    clear(): void;
}

export interface KeyValueStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

/** Scopes stored recovery identifiers by app, realm, and user. Never persists billing, tokens, or actions. */
export function createCheckoutStorage(
    storage: KeyValueStorage | null | undefined,
    scope: { appKey: string; realmKey: string; userId: string },
): CheckoutStorage {
    if (!storage || !scope.appKey || !scope.realmKey || !scope.userId) {
        return { read: () => null, save: () => undefined, clear: () => undefined };
    }
    const key = "mosaic-commerce:checkout:" + JSON.stringify([scope.appKey, scope.realmKey, scope.userId]);
    return {
        read() {
            try {
                const raw = storage.getItem(key);
                if (!raw) return null;
                const parsed = JSON.parse(raw) as Partial<StoredCheckoutIntent>;
                if (typeof parsed.productCode !== "string" || typeof parsed.requestId !== "string") return null;
                return {
                    productCode: parsed.productCode,
                    requestId: parsed.requestId,
                    ...(typeof parsed.checkoutId === "string" ? { checkoutId: parsed.checkoutId } : {}),
                };
            } catch {
                return null;
            }
        },
        save(intent) {
            const safe: StoredCheckoutIntent = {
                productCode: String(intent.productCode),
                requestId: String(intent.requestId),
                ...(intent.checkoutId ? { checkoutId: String(intent.checkoutId) } : {}),
            };
            try { storage.setItem(key, JSON.stringify(safe)); } catch {}
        },
        clear() {
            try { storage.removeItem(key); } catch {}
        },
    };
}

export type CheckoutStartRequest =
    | { kind: "product"; productCode: string; requestId?: string }
    | { kind: "draft"; quoteId: string }
    | { kind: "order"; orderNo: string };

export function normalizeCheckoutStart(input: CheckoutStartRequest): CheckoutStartInput {
    if (input.kind === "product") {
        const requestId = input.requestId || generateRequestId();
        return { kind: "product", productCode: input.productCode, requestId };
    }
    return input;
}

function generateRequestId(): string {
    const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
    return "req-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
}
