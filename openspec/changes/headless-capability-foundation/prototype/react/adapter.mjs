import { createContext, createElement as h, useContext, useEffect, useState } from 'react';

const SdkContext = createContext(null);

/** Host adapter only: no SDK implementations, remote addresses or global user state. */
export function ShellProvider({ shell, capabilities, children, loading = '正在加载页面所需能力…', renderError }) {
  const signature = JSON.stringify([...new Set(capabilities)]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(null);
  useEffect(() => {
    let active = true;
    const keys = JSON.parse(signature);
    Promise.all(keys.map(async key => [key, await shell.getSdk(key)]))
      .then(entries => { if (active) setState({ shell, signature, attempt, sdks: new Map(entries) }); })
      .catch(error => { if (active) setState({ shell, signature, attempt, error }); });
    return () => { active = false; };
  }, [shell, signature, attempt]);
  if (state?.shell !== shell || state.signature !== signature || state.attempt !== attempt)
    return h('p', { role: 'status' }, loading);
  if (state.error) {
    const retry = () => setAttempt(value => value + 1);
    return renderError ? renderError(state.error, retry) : h('div', { role: 'alert' },
      h('p', null, state.error.message), h('button', { onClick: retry }, '重新尝试'));
  }
  return h(SdkContext.Provider, { value: state.sdks }, children);
}

export function useSdk(capability) {
  const sdks = useContext(SdkContext);
  if (!sdks?.has(capability)) throw new Error(`能力未在 ShellProvider 中预加载：${capability}`);
  return sdks.get(capability);
}
