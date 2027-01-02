import type { MorphixBinding, MorphixRedemption } from './server';

interface TransportConfig {
  origin: string;
  issuer: string;
  serviceSecret: string;
  timeoutMs?: number;
}

const challengePattern = /^[A-Za-z0-9_-]{43}$/;

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\s\x00-\x1f\x7f]/.test(value);
}

function bindingFields(input: MorphixBinding): MorphixBinding {
  const { transactionId, site, realm, connection, audience } = input;
  if (![transactionId, site, realm, connection, audience].every(validText)) {
    throw new Error('Invalid Morphix transaction binding');
  }
  return { transactionId, site, realm, connection, audience };
}

export function createMorphixLoginTransport(
  { origin, issuer, serviceSecret, timeoutMs = 5000 }: TransportConfig,
  send: typeof fetch = fetch,
) {
  if (!URL.canParse(origin) || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
      !validText(issuer) || !/^[A-Za-z0-9._~+/-]+=*$/.test(serviceSecret) || typeof serviceSecret !== 'string' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) {
    throw new Error('Invalid Morphix transport configuration');
  }

  async function post(action: 'start' | 'redeem', body: MorphixRedemption | MorphixBinding & { expiresInSeconds: number }) {
    try {
      const response = await send(origin + '/identity/mosaic-login/' + action, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: 'Bearer ' + serviceSecret, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel();
        throw new Error();
      }
      const result: unknown = await response.json();
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
      return result as Record<string, unknown>;
    } catch {
      // Do not propagate request headers, upstream bodies or network error details.
      throw new Error('Morphix login service request failed');
    }
  }

  return {
    async start(binding: MorphixBinding, expiresInSeconds: number) {
      if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 300) {
        throw new Error('Invalid Morphix challenge lifetime');
      }
      const result = await post('start', { ...bindingFields(binding), expiresInSeconds });
      if (Object.keys(result).length !== 1 || typeof result.challengeId !== 'string' || !challengePattern.test(result.challengeId)) {
        throw new Error('Invalid Morphix challenge response');
      }
      return result.challengeId;
    },
    async redeem(input: MorphixRedemption) {
      if (typeof input.challengeId !== 'string' || !challengePattern.test(input.challengeId)) {
        throw new Error('Invalid Morphix challenge');
      }
      const { challengeId } = input;
      const result = await post('redeem', { ...bindingFields(input), challengeId });
      const { subject, authenticatedAt } = result;
      if (Object.keys(result).length !== 3 || result.issuer !== issuer || !validText(subject) ||
          typeof authenticatedAt !== 'string' || !Number.isFinite(Date.parse(authenticatedAt)) ||
          new Date(authenticatedAt).toISOString() !== authenticatedAt) {
        throw new Error('Invalid Morphix redemption response');
      }
      return { issuer, subject, authenticatedAt: new Date(authenticatedAt) };
    },
  };
}
