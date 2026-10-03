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
  return <section aria-label="Supplier login example">
    {error && <p role="alert">{error}</p>}
    {!prepared ? <button type="button" disabled={busy} onClick={() => { void prepare(); }}>Continue with supplier</button> :
      <form onSubmit={event => { event.preventDefault(); void authenticate(); }}>
        <label>Supplier account<input value={account} required onChange={event => setAccount(event.target.value)} /></label>
        <label>Supplier passphrase<input value={passphrase} required type="password" onChange={event => setPassphrase(event.target.value)} /></label>
        <button type="submit" disabled={busy}>Authorize account</button>
      </form>}
    <button type="button" disabled={busy} onClick={() => { void onCancel(); }}>Cancel supplier login</button>
  </section>;
}
