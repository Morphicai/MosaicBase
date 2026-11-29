import type { HttpClient } from '@mosaic-base/shell';
import type { AuthHttpRequest, AuthHttpTransport, AuthResult } from '../types';

/** Auth owns envelope interpretation; the selected HTTP provider owns transport policy. */
export function createHttpAuthTransport(http: HttpClient, signal: AbortSignal): AuthHttpTransport {
  return { async request<T>(request: AuthHttpRequest): Promise<AuthResult<T>> {
    try {
      signal.throwIfAborted();
      const options = { signal, skipDedup: true };
      const body = request.method === 'GET'
        ? await http.get<any>(request.path, options)
        : await http.post<any>(request.path, request.body, options);
      signal.throwIfAborted();
      if (body?.code === 200) return { data: body.data, error: null };
      return errorResult(body, typeof body?.code === 'number' ? body.code : null);
    } catch (error) {
      const failure = error as { status?: number; data?: unknown };
      return errorResult(failure.data, failure.status ?? null);
    }
  } };
}

function errorResult(body: any, status: number | null): AuthResult<never> {
  return { data: null, error: {
    code: typeof body?.code === 'string' ? body.code : status === 401 ? 'unauthorized' : status !== null ? 'request_failed' : 'network_error',
    message: typeof body?.message === 'string' ? body.message : typeof body?.msg === 'string' ? body.msg : 'Auth request failed',
    ...(typeof body?.messageLocale === 'string' && { messageLocale: body.messageLocale }),
    status, retryable: status === null || status >= 500 || status === 429,
  } };
}
