const sensitiveKey = /^(?:password(?:hash)?|passphrase|newpassword|oldpassword|.*secret.*|.*tokens?|.*ticket.*|authorization|cookie|setcookie|apikey|privatekey|credentialpayload|runtimesecret|codeverifier|linkid|verifycode)$/i;
const isSensitive = (key) => sensitiveKey.test(key.replace(/[-_]/g, ''));
const isPasswordPolicy = (key, value) => key === 'password' && value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length > 0 && Object.entries(value).every(([name, limit]) =>
    ['minimumLength', 'maximumLength'].includes(name) && Number.isInteger(limit));
const isSecretFieldMetadata = (key, value) => key === 'runtimeSecretFields' && Array.isArray(value) &&
  value.every((field) => typeof field === 'string' || field && typeof field === 'object' && !Array.isArray(field) &&
    typeof field.key === 'string' && Object.entries(field).every(([name, item]) =>
      ['key', 'label', 'type', 'required', 'public', 'help', 'placeholder'].includes(name) &&
      ['string', 'boolean'].includes(typeof item)));
const isSafeMetadata = (key, value) => key === 'secret' && typeof value === 'boolean' || isPasswordPolicy(key, value) || isSecretFieldMetadata(key, value) || /(?:Secret|Credential)Configured$/.test(key) && typeof value === 'boolean';

/** Request values and credentials are also removed when a server echoes them in arbitrary text. */
export class Redactor {
  values = new Set();

  remember(value) {
    if (typeof value === 'string' && value) this.values.add(value);
  }

  rememberOpaque(value) {
    if (typeof value === 'string') this.remember(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(item => this.rememberOpaque(item));
  }

  collect(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (isSensitive(key) && !isSafeMetadata(key, item)) {
        const rememberAll = (field) => {
          if (typeof field === 'string') this.remember(field);
          else if (field && typeof field === 'object') Object.values(field).forEach(rememberAll);
        };
        rememberAll(item);
      }
      else this.collect(item);
    }
  }

  text(value) {
    let result = value;
    for (const secret of [...this.values].sort((a, b) => b.length - a.length)) result = result.split(secret).join('[REDACTED]');
    result = result.replace(/\bBearer\s+[^\s"<>]+/gi, 'Bearer [REDACTED]');
    result = result.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]');
    // OAuth authorization codes and signed download proofs must not leak through URL strings.
    return result.replace(/([?&](?:code|access_token|refresh_token|token|signature|sig|x-amz-signature)=)[^&#\s]*/gi, '$1[REDACTED]');
  }

  sanitize(value) {
    this.collect(value);
    const walk = (item) => {
      if (typeof item === 'string') return this.text(item);
      if (Array.isArray(item)) return item.map(walk);
      if (!item || typeof item !== 'object') return item;
      return Object.fromEntries(Object.entries(item).map(([key, field]) =>
        [key, isSensitive(key) && !isSafeMetadata(key, field) ? '[REDACTED]' : walk(field)]));
    };
    return walk(value);
  }
}

export function renderOutput(report, json) {
  if (json) return JSON.stringify(report, null, 2) + '\n';
  const calls = report.calls || (report.method ? [report] : []);
  const lines = [`${report.target} ${report.origin} · ${report.actor || 'anonymous'}`];
  for (const call of calls) lines.push(`${call.method} ${call.path} → HTTP ${call.httpStatus ?? 'unavailable'} · code=${call.businessCode ?? '-'} · ${call.durationMs}ms`);
  if (report.error) lines.push(`Error: ${report.error.message}`);
  if ('data' in report) lines.push(JSON.stringify(report.data, null, 2));
  if (report.expectation) lines.push(`Expected HTTP ${report.expectation.expected}: ${report.expectation.matched ? 'matched' : 'mismatch'}`);
  return lines.join('\n') + '\n';
}
