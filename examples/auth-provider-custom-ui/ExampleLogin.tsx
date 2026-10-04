'use client';
import { useState } from 'react';
import type { ProviderLoginProps } from '../../packages/auth-ui/src/login-ui-registry';

/** The supplier owns every view and step here; the platform never parses account/passphrase. */
export function ExampleLogin({ bridge, onReady, onCancel }: ProviderLoginProps) {
  const [prepared, setPrepared] = useState(false), [busy, setBusy] = useState(false);
  const [account, setAccount] = useState(''), [passphrase, setPassphrase] = useState(''), [error, setError] = useState<string | null>(null);
  const prepare = async () => {
    setBusy(true); setError(null);
    const result = await bridge.invoke('prepare', { selection: { category: 'account' } });
    setBusy(false);
    if (result.error) setError(result.error.message); else setPrepared(true);
  };
  const authenticate = async () => {
    setBusy(true); setError(null);
    try {
      const result = await bridge.invoke('authenticate', { account, passphrase });
      if (result.error) { setError(result.error.message); return; }
      if (!result.data.completionTicket) { setError('Supplier did not return a completion credential'); return; }
      const finished = await onReady(result.data.completionTicket);
      if (finished.error) setError(finished.error.message);
    } finally { setPassphrase(''); setBusy(false); }
  };
  const input = { width: '100%', minHeight: 44, display: 'block', marginTop: 8, border: '1px solid var(--auth-border-color)', borderRadius: 'var(--auth-border-radius)', padding: '10px 12px', color: 'var(--auth-text-color)', background: 'var(--auth-input-background-color)' };
  const button = { ...input, cursor: 'pointer', fontWeight: 600 };
  return <section aria-label="Supplier login example">
    {error && <p role="alert" style={{ color: 'var(--auth-error-color)' }}>{error}</p>}
    {!prepared ? <button type="button" style={button} disabled={busy} onClick={() => { void prepare(); }}>Continue with supplier</button> :
      <form onSubmit={event => { event.preventDefault(); void authenticate(); }}>
        <label>Supplier account<input style={input} value={account} required onChange={event => setAccount(event.target.value)} /></label>
        <label style={{ display: 'block', marginTop: 16 }}>Supplier passphrase<input style={input} value={passphrase} required type="password" onChange={event => setPassphrase(event.target.value)} /></label>
        <button type="submit" style={{ ...button, color: 'var(--auth-background-color)', background: 'var(--auth-accent-color)' }} disabled={busy}>Authorize account</button>
      </form>}
    <button type="button" style={{ ...button, border: 'none', color: 'var(--auth-muted-color)', background: 'transparent' }} disabled={busy} onClick={() => { void onCancel(); }}>Cancel supplier login</button>
  </section>;
}
