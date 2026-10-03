import { randomUUID } from 'node:crypto';
import { Cookie } from 'tough-cookie';
import { resolvePath } from './target.mjs';

export class ApiClient {
  calls = [];

  constructor({ target, session, redactor, timeoutMs = 10000, bearer, headers = {} }) {
    this.target = target; this.session = session; this.redactor = redactor;
    this.timeoutMs = timeoutMs; this.bearer = bearer; this.headers = headers;
    redactor.remember(bearer);
  }

  async request(method, path, body) {
    const url = resolvePath(this.target.origin, path);
    const started = Date.now();
    const requestId = randomUUID();
    const report = { target: this.target.name, origin: this.target.origin, actor: this.session.actor,
      method, path: `${url.pathname}${url.search}`, transportOk: false, httpStatus: null, businessCode: null,
      requestId, durationMs: 0, data: null, message: null, cookieChanges: [] };
    this.calls.push(report);
    this.redactor.collect(body);
    // Adapter actions carry supplier-defined fields; their names cannot identify secrets.
    if (/^\/api\/auth\/transactions\/[^/]+\/actions\//.test(url.pathname)) this.redactor.rememberOpaque(body?.values);
    const headers = new Headers(this.headers);
    headers.set('Accept', 'application/json');
    headers.set('X-Optimus-Request-Id', requestId);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const cookie = this.session.jar.getCookieStringSync(url.href);
    if (cookie && this.session.actor !== 'anonymous') headers.set('Cookie', cookie);
    const bearer = this.bearer || this.session.bearer;
    if (bearer && this.session.actor !== 'anonymous') headers.set('Authorization', `Bearer ${bearer.replace(/^Bearer\s+/i, '')}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // Redirects are returned as facts: credentials never follow another origin,
      // and OAuth callback Set-Cookie is retained before any host navigation.
      const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal, redirect: 'manual', cache: 'no-store' });
      report.httpStatus = response.status;
      report.requestId = response.headers.get('x-optimus-request-id') || response.headers.get('x-request-id') || requestId;
      report.location = response.headers.get('location');
      const text = await response.text();
      let payload;
      try { payload = JSON.parse(text); } catch { payload = text; }
      this.redactor.collect(payload);
      const envelope = payload && typeof payload === 'object' && !Array.isArray(payload);
      report.businessCode = envelope ? payload.code ?? null : null;
      report.data = envelope && Object.hasOwn(payload, 'data') ? payload.data : payload;
      report.message = envelope ? payload.msg ?? payload.message ?? null : null;
      for (const rawCookie of response.headers.getSetCookie()) {
        const parsed = Cookie.parse(rawCookie);
        if (!parsed) { report.cookieChanges.push({ action: 'rejected', reason: 'invalid_cookie' }); continue; }
        this.redactor.remember(parsed.value);
        const change = { name: parsed.key, action: parsed.expiryTime() <= Date.now() ? 'clear' : 'set',
          httpOnly: parsed.httpOnly, secure: parsed.secure, path: parsed.path || '/' };
        try {
          if (this.session.actor !== 'anonymous') this.session.jar.setCookieSync(rawCookie, url.href);
        } catch { change.action = 'rejected'; change.reason = 'cookie_domain_or_policy'; }
        report.cookieChanges.push(change);
      }
      report.transportOk = true;
    } catch {
      report.error = { code: controller.signal.aborted ? 'timeout' : 'network_error',
        message: controller.signal.aborted ? 'Gateway request timed out' : 'Gateway request did not complete' };
    } finally { clearTimeout(timer); report.durationMs = Date.now() - started; }
    return report;
  }

  /** SDK protocol conversion preserves the actual HTTP calls for the CLI report. */
  authTransport() {
    return { request: async (input) => {
      const call = await this.request(input.method, `/api${input.path}`, input.body);
      if (!call.transportOk) return { data: null, error: { ...call.error, status: null, retryable: true } };
      if (call.httpStatus < 200 || call.httpStatus >= 300 || call.businessCode !== 200) {
        const status = typeof call.businessCode === 'number' && call.businessCode !== 200 ? call.businessCode : call.httpStatus;
        return { data: null, error: { code: typeof call.businessCode === 'string' ? call.businessCode : 'request_failed',
          message: typeof call.message === 'string' ? call.message : 'Auth request failed', status,
          retryable: call.httpStatus >= 500 || call.httpStatus === 429 } };
      }
      return { data: call.data, error: null };
    } };
  }
}
