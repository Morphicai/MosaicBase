import { validateReviewedIdentityEvidence } from "./reviewed-identity-evidence";
import axios from 'axios';
import { BadRequestException } from '@nestjs/common';
import type { AuthAdapterActionResult, AuthFormSchema, AuthProviderConnection, AuthProviderDriver, AuthProviderInput, AuthProviderTransaction, VerifiedExternalIdentity } from '@mosaic-base/auth-provider-contract';
import { normalizeIdentifier } from '../account-identifier-value';
import { assertSupabasePublicKey } from './supabase-public-key';
import { supabaseGoogleConfig } from './supabase-google.provider';
import { verifySupabaseAccessToken } from './supabase-social.provider';
import { JwksResolver } from './jwt-verifier';

const COOLDOWN_MS = 60_000;
const MAX_ATTEMPTS = 5;
type PhoneState = { phone: string; sentAt: number; attempts: number };
export function supabasePhoneForm(allowSignUp = false): AuthFormSchema {
  return { version: 1, operations: allowSignUp ? ['signIn', 'signUp'] : ['signIn'], fields: [
    { id: 'phone', type: 'text', label: '手机号', semantic: 'identifier', inputMode: 'tel', required: true,
      placeholder: '+15555550100', help: '请填写 +国际区号和手机号，例如 +15555550100；无需密码', validation: { format: 'phone', maxLength: 40 } },
  ], actions: [{ key: 'send', label: '发送验证码', fieldIds: ['phone'] }] };
}
function verificationForm(state: PhoneState, notice?: AuthFormSchema['notice']): AuthFormSchema {
  return { version: 1, fields: [{ id: 'code', type: 'otp', label: '短信验证码', semantic: 'otp', inputMode: 'numeric', secret: true, required: true, validation: { maxLength: 32 } }],
    actions: [{ key: 'verify', label: '验证并登录', fieldIds: ['code'] },
      { key: 'resend', label: '重新发送', fieldIds: [], availableAt: new Date(state.sentAt + COOLDOWN_MS).toISOString() }],
    ...(notice ? { notice } : {}) };
}
/** Supplier SMS and verification remain server-only; steps are owned by this adapter. */
export class SupabasePhoneOtpProvider implements AuthProviderDriver {
  readonly driverKey = 'supabase-phone-otp';
  identityEvidenceSources() { return { phone: ['supabase-phone-otp'] }; }
  validateIdentityEvidence(connection, _transaction, identity) { validateReviewedIdentityEvidence(connection, identity); }
  constructor(private readonly jwks: JwksResolver = new JwksResolver(), private readonly clock: () => number = Date.now) {}
  async begin(_connection: AuthProviderConnection, transaction: AuthProviderTransaction) {
    const signup = Array.isArray(transaction.context.allowedOperations) && transaction.context.allowedOperations.includes('signUp');
    if (transaction.context.operation === 'signUp' && !signup) throw new BadRequestException('当前来源未开放注册');
    return { mode: 'form' as const, form: supabasePhoneForm(signup) };
  }
  async invoke(connection: AuthProviderConnection, transaction: AuthProviderTransaction, action: string, values: AuthProviderInput): Promise<AuthAdapterActionResult> {
    if (transaction.expiresAt.getTime() <= this.clock()) throw new BadRequestException('登录请求已过期，请重新开始');
    const config = supabaseGoogleConfig(connection.publicConfig), key = connection.secrets?.clientKey;
    if (!key) throw new BadRequestException('供应商公共客户端 Key 尚未配置');
    assertSupabasePublicKey(key);
    const saved = transaction.context.adapterState as PhoneState | undefined;
    if (action === 'send' || action === 'resend') {
      if (action === 'send' && saved || action === 'resend' && !saved) throw new BadRequestException('短信登录步骤不匹配');
      let phone: string;
      if (action === 'resend') phone = saved!.phone;
      else {
        try { phone = normalizeIdentifier('phone', typeof values.phone === 'string' && values.phone.length <= 40 ? values.phone : ''); }
        catch {
          return { form: { ...supabasePhoneForm((transaction.context.allowedOperations as string[] || []).includes('signUp')),
            notice: { kind: 'error', message: '手机号需包含国际区号，以 + 开头，例如 +15555550100' } } };
        }
      }
      if (saved && this.clock() < saved.sentAt + COOLDOWN_MS) return { form: verificationForm(saved, { kind: 'error', message: '请等待冷却结束后重新发送' }) };
      const createUser = transaction.context.operation === 'signUp';
      if (createUser && !(transaction.context.allowedOperations as string[] || []).includes('signUp')) throw new BadRequestException('当前来源未开放注册');
      try {
        await axios.post(config.issuer + '/otp', { phone, channel: 'sms', create_user: createUser }, this.http(key));
      } catch (error) {
        const message = this.errorMessage(error, '短信发送失败，请检查供应商短信配置或稍后重试');
        return { form: saved ? verificationForm(saved, { kind: 'error', message }) : { ...supabasePhoneForm((transaction.context.allowedOperations as string[] || []).includes('signUp')), notice: { kind: 'error', message } } };
      }
      const state: PhoneState = { phone, sentAt: this.clock(), attempts: 0 };
      return { state: { ...state }, form: verificationForm(state, { kind: 'info', message: '短信已请求发送，请输入收到的验证码' }) };
    }
    if (action !== 'verify' || !saved) throw new BadRequestException('请先发送验证码');
    if (saved.attempts >= MAX_ATTEMPTS) return { form: { version: 1, fields: [], notice: { kind: 'error', message: '验证次数已用尽，请重新开始' } } };
    const code = typeof values.code === 'string' ? values.code.trim() : '';
    const state = { ...saved, attempts: saved.attempts + 1 };
    try {
      if (!/^\d{1,32}$/.test(code)) throw new BadRequestException('验证码输入无效');
      const response = await axios.post(config.issuer + '/verify', { phone: saved.phone, token: code, type: 'sms' }, this.http(key));
      const identity = await this.identity(connection, response.data, saved.phone, key);
      return { identity };
    } catch (error) {
      const message = state.attempts >= MAX_ATTEMPTS ? '验证次数已用尽，请重新开始' : this.errorMessage(error, '验证码无效、已过期或供应商暂时不可用，请重试');
      return { state: { ...state }, form: state.attempts >= MAX_ATTEMPTS ? { version: 1, fields: [], notice: { kind: 'error', message } } : verificationForm(state, { kind: 'error', message }) };
    }
  }
  private http(key: string) { return { timeout: 5000, maxRedirects: 0, maxContentLength: 65536, headers: { apikey: key } }; }
  private errorMessage(error: unknown, fallback: string): string {
    return axios.isAxiosError(error) && error.response?.status === 429 ? '供应商请求过于频繁，请稍后重试' : fallback;
  }
  private async identity(connection: AuthProviderConnection, body: any, phone: string, key: string): Promise<VerifiedExternalIdentity> {
    if (typeof body?.access_token !== 'string' || typeof body?.user?.id !== 'string') throw new Error('Invalid supplier result');
    const config = supabaseGoogleConfig(connection.publicConfig);
    const verified = await verifySupabaseAccessToken(config, key, body.access_token, body.user, this.jwks);
    const user = verified.user;
    const confirmed = typeof user.phone_confirmed_at === 'string' && Number.isFinite(Date.parse(user.phone_confirmed_at));
    const actualPhone = typeof user.phone === 'string' ? normalizeIdentifier('phone', user.phone.startsWith('+') ? user.phone : '+' + user.phone) : null;
    if (String(verified.jwt.claims.sub) !== String(user.id) || !confirmed || actualPhone !== phone) throw new Error('Invalid supplier phone proof');
    const authenticatedAt = new Date();
    return { connectionId: connection.connectionId, issuer: config.issuer, subject: String(user.id), authenticatedAt,
      expiresAt: new Date(Number(verified.jwt.claims.exp) * 1000), evidence: { protocol: 'supabase-phone-otp', algorithm: String(verified.jwt.header.alg) },
      verifiedPhone: { value: phone, source: 'supabase-phone-otp', upstreamIssuer: config.issuer, upstreamSubject: String(user.id), observedAt: authenticatedAt, method: 'sms-otp', evidenceRef: 'verified-supabase-sms-otp' },
      profile: { phone, phoneVerified: true, ...(typeof user.email === 'string' ? { email: user.email } : {}),
        ...(user.email_confirmed_at ? { emailVerified: true } : {}), ...(typeof user.user_metadata?.full_name === 'string' ? { displayName: user.user_metadata.full_name } : {}) } };
  }
}
