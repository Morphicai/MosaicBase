import { importPKCS8, SignJWT } from 'jose';
import { METHOD_CATALOG, methodConfig, methodReady } from './method-catalog.mjs';

export async function socialOptions(settings, overrides = {}) {
  const result = {};
  for (const definition of METHOD_CATALOG.filter(item => item.social && methodReady(settings, item.key))) {
    const config = methodConfig(settings, definition.key);
    const fields = Object.fromEntries(definition.fields.map(item => [item.key, config[item.key]]));
    if (definition.key === 'apple') {
      if (!/^[A-Z0-9]{10}$/.test(config.teamId) || !/^[A-Z0-9]{10}$/.test(config.keyId)) throw Error('Apple Team ID and Key ID are invalid');
      const key = await importPKCS8(config.privateKey, 'ES256');
      result.apple = { clientId: config.clientId, clientSecret: await new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', kid: config.keyId }).setIssuer(config.teamId).setAudience('https://appleid.apple.com')
        .setSubject(config.clientId).setIssuedAt().setExpirationTime('24h').sign(key) };
    } else result[definition.key] = fields;
    // Better Auth's common provider initialization also checks clientId; TikTok names it clientKey.
    if (definition.key === 'tiktok') result.tiktok.clientId = config.clientKey;
    Object.assign(result[definition.key], overrides[definition.key] || {});
  }
  return result;
}
