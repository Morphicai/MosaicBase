import { readPage } from '../server';
import { BrowserEntry } from './sdk-panel';
export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ locale?: string }> }) {
  const locale = (await searchParams).locale === 'zh-CN' ? 'zh-CN' : 'en-US';
  const { messages, bootstrap, namespace } = await readPage(locale);
  return <main><header><p className="eyebrow">MOSAIC BASE / SHELL</p><h1>Compose capabilities. Keep your application.</h1><p>Real Core translations · Browser and Node Module Federation</p></header>
    <section className="card"><p className="eyebrow">SERVER RENDERED</p><h2>Content before JavaScript</h2><p id="ssr-message" className="message">{messages.greeting}</p><p className="muted">{namespace} · {locale} · request-scoped SDK</p></section>
    <section className="card"><p className="eyebrow">BROWSER SDK</p><h2>One capability interface</h2><pre>const sdk = useSdk(officialCapability(bootstrap, 'mosaic.i18n'));{ '\n' }await sdk.load(namespace, locale);</pre><BrowserEntry bootstrap={bootstrap} initialMessages={messages} initialLocale={locale} namespace={namespace} /></section>
    <footer>Minimal host: HTTP + translations. No storage, authentication, or fixed site layout.</footer></main>;
}
