import './federation-test-runtime';
import { createHmac } from 'crypto';
import { createServer, Server } from 'http';
import { SupabasePhoneOtpProvider } from '../supabase-phone-otp.provider';
import type { AuthProviderConnection, AuthProviderTransaction } from '@mosaic-base/auth-provider-contract';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
describe('Supabase phone OTP adapter', () => {
  let server: Server, issuer: string, token: string, user: any, request: any, status: number, now: number, sent: number, verified: number;
  const connection = (): AuthProviderConnection => ({ connectionId: 'c1', connectionKey: 'phone', driverKey: 'supabase-phone-otp', publicConfig: { issuer, redirectUri: 'http://localhost:8084/api/auth/callback' }, secrets: { clientKey: 'sb_publishable_fixture' } });
  const transaction = (): AuthProviderTransaction => ({ transactionId: 'tx', connectionId: 'c1', realmKey: 'fixture', driverKey: 'supabase-phone-otp', createdAt: new Date(now), expiresAt: new Date(now + 600000), context: { operation: 'signIn', allowedOperations: ['signIn'] } });
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/auth/v1/user') { res.end(JSON.stringify(user)); return; }
      const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); request = JSON.parse(Buffer.concat(chunks).toString());
      if (req.url === '/auth/v1/otp') sent++; else if (req.url === '/auth/v1/verify') verified++;
      if (status) { res.statusCode = status; res.end(JSON.stringify({ message: 'private-provider-error' })); return; }
      if (req.url === '/auth/v1/otp') { res.end('{}'); return; }
      const seconds = Math.floor(Date.now()/1000), value = `${encode({ alg: 'HS256' })}.${encode({ iss: issuer, aud: 'authenticated', sub: 'supplier-user', iat: seconds, exp: seconds+300 })}`;
      token = value + '.' + createHmac('sha256', 'fixture').update(value).digest('base64url');
      res.end(JSON.stringify({ access_token: token, user }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); issuer = `http://127.0.0.1:${(server.address() as any).port}/auth/v1`;
  });
  beforeEach(() => { now = Date.now(); sent = 0; verified = 0; status = 0; request = null; user = { id: 'supplier-user', phone: '15555550100', phone_confirmed_at: new Date().toISOString() }; });
  afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
  async function send(provider: SupabasePhoneOtpProvider, tx: AuthProviderTransaction) { const result = await provider.invoke(connection(), tx, 'send', { phone: '+1 (555) 555-0100' }); tx.context.adapterState = result.state; return result; }
  it('sends without creating a user during signin and verifies the exact saved phone', async () => {
    const provider = new SupabasePhoneOtpProvider(undefined, () => now), tx = transaction();
    const result = await send(provider, tx); expect(request).toEqual({ phone: '+15555550100', channel: 'sms', create_user: false });
    expect(result.form?.fields[0].type).toBe('otp'); expect(result.identity).toBeUndefined();
    const done = await provider.invoke(connection(), tx, 'verify', { code: '123456', phone: '+19999999999' });
    expect(request).toEqual({ phone: '+15555550100', token: '123456', type: 'sms' });
    expect(done.identity).toMatchObject({ subject: 'supplier-user', profile: { phone: '+15555550100', phoneVerified: true }, verifiedPhone: { source: 'supabase-phone-otp', value: '+15555550100' } });
    expect(JSON.stringify(done)).not.toContain(token); expect(JSON.stringify(done)).not.toContain('123456');
  });
  it('explicit signup respects inspected registration support', async () => {
    const provider = new SupabasePhoneOtpProvider(), tx = transaction(); tx.context.operation = 'signUp';
    await expect(provider.begin(connection(), tx)).rejects.toThrow('未开放注册');
    tx.context.allowedOperations = ['signIn', 'signUp']; await send(provider, tx); expect(request.create_user).toBe(true);
  });
  it.each(['55555550100', '+05555550100', 'not-a-phone', '5'.repeat(41)])('returns actionable phone validation without calling SMS: %s', async phone => {
    const provider = new SupabasePhoneOtpProvider(undefined, () => now), tx = transaction();
    const invalid = await provider.invoke(connection(), tx, 'send', { phone });
    expect(invalid.form?.notice).toMatchObject({ kind: 'error', message: expect.stringContaining('国际区号') });
    expect(invalid.form?.fields[0].help).toContain('国际区号');
    expect(invalid.state).toBeUndefined(); expect(invalid.identity).toBeUndefined(); expect(sent).toBe(0);
    await send(provider, tx); expect(sent).toBe(1);
  });
  it('enforces resend cooldown and reuses the bound number', async () => {
    const provider = new SupabasePhoneOtpProvider(undefined, () => now), tx = transaction(); await send(provider, tx);
    expect((await provider.invoke(connection(), tx, 'resend', { phone: '+19999999999' })).form?.notice?.kind).toBe('error'); expect(sent).toBe(1);
    now += 60001; await provider.invoke(connection(), tx, 'resend', {}); expect(sent).toBe(2); expect(request.phone).toBe('+15555550100');
  });
  it('bounds incorrect verification attempts and never returns supplier errors or tokens', async () => {
    const provider = new SupabasePhoneOtpProvider(undefined, () => now), tx = transaction(); await send(provider, tx); status = 400;
    for (let i=0;i<5;i++) { const result = await provider.invoke(connection(), tx, 'verify', { code: '000000' }); tx.context.adapterState = result.state; expect(result.identity).toBeUndefined(); expect(JSON.stringify(result)).not.toContain('private-provider-error'); }
    await provider.invoke(connection(), tx, 'verify', { code: '123456' }); expect(verified).toBe(5);
  });
  it.each(['wrong-phone', 'unconfirmed-phone', 'wrong-user'])('rejects inconsistent supplier identity: %s', async kind => {
    const provider = new SupabasePhoneOtpProvider(undefined, () => now), tx = transaction(); await send(provider, tx);
    if (kind === 'wrong-phone') user.phone = '15555550200'; if (kind === 'unconfirmed-phone') user.phone_confirmed_at = null; if (kind === 'wrong-user') user.id = 'other';
    const result = await provider.invoke(connection(), tx, 'verify', { code: '123456' }); expect(result.identity).toBeUndefined(); expect(result.form?.notice?.kind).toBe('error');
  });
  it('reports unavailable SMS delivery without constructing a challenge or user', async () => {
    const provider = new SupabasePhoneOtpProvider(), tx = transaction(); status = 503;
    const result = await send(provider, tx); expect(result.state).toBeUndefined(); expect(result.identity).toBeUndefined(); expect(result.form?.notice?.message).toContain('短信发送失败');
  });
});
