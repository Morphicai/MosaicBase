import { getCurrentAdapter } from '@better-auth/core/context';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomUUID } from 'node:crypto';
export const CONTACT_CLAIM = 'https://optimus.local/auth/contacts';
export const SECURITY_CLAIM = 'https://optimus.local/auth/account-security';
export const LINK_CLAIM = 'https://optimus.local/auth/link-eligible';
export const authRequest = new AsyncLocalStorage();
const trustedEmailProviders = new Set(['github', 'apple', 'discord', 'linkedin']);
export function observeUpstream({ user, source }) {
  const receipt = authRequest.getStore(), key = source.oauth?.providerId;
  if (!receipt || source.method !== 'oauth' || user.emailVerified !== true || typeof user.email !== 'string') return;
  const profile = source.oauth.profile;
  const googleAuthority = key === 'google' && (/@(?:gmail|googlemail)\.com$/i.test(user.email) || typeof profile?.hd === 'string' && user.email.toLowerCase().endsWith('@' + profile.hd.toLowerCase()));
  if (trustedEmailProviders.has(key) || googleAuthority) receipt.email = { value: user.email.toLowerCase(), provider: key };
}
export async function accountState(adapter, secret, subject) {
  const user = await adapter.findOne({ model: 'user', where: [{ field: 'id', value: subject }] });
  if (typeof user?.authSecurityEpoch !== 'string') throw Error('Account security epoch unavailable');
  const credential = await adapter.findOne({ model: 'account', where: [{ field: 'userId', value: subject }, { field: 'providerId', value: 'credential' }] });
  return { subject, version: createHmac('sha256', secret).update('optimus-account-security-v1\0' + subject + '\0' + user.authSecurityEpoch + '\0' + (credential?.password || 'no-password')).digest('base64url'), autoLinkEligible: !credential?.password };
}
export async function sessionAssurance(adapter, secret, session, context, method) {
  adapter = await getCurrentAdapter(adapter);
  const user = await adapter.findOne({ model: 'user', where: [{ field: 'id', value: session.userId }] });
  const current = await accountState(adapter, secret, session.userId), observedAt = new Date().toISOString(), contacts = [];
  const receipt = authRequest.getStore()?.email;
  if (user && typeof user.email === 'string' && !user.email.endsWith('.invalid') && user.emailVerified === true &&
      (['email-otp', 'magic-link'].includes(method) || receipt?.provider === method && receipt.value === user.email.toLowerCase())) {
    contacts.push({ kind: 'email', value: user.email, observedAt, method: ['email-otp', 'magic-link'].includes(method) ? method : 'verified-upstream-email' });
  }
  if (method === 'phone-otp' && user?.phoneNumberVerified === true && user.phoneNumber === context?.body?.phoneNumber) contacts.push({ kind: 'phone', value: user.phoneNumber, observedAt, method: 'sms-otp' });
  return { accountSecurityVersion: current.version, contactProofs: JSON.stringify(contacts), authLinkEligible: current.autoLinkEligible && contacts.length > 0 };
}

export async function beforeAccountDelete(account, context) {
  if (account.providerId === 'credential') {
    const adapter = await getCurrentAdapter(context.context.adapter);
    await adapter.update({ model: 'user', where: [{ field: 'id', value: account.userId }], update: { authSecurityEpoch: randomUUID() } });
  }
  return true;
}
