import Link from 'next/link';
import { createOptimusClient, type ArticleListResponse } from '@optimus/client-sdk';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Published articles API and SDK' };

export default async function ArticleSdkDocs({ searchParams }: { searchParams: Promise<{ locale?: string }> }) {
  const { locale } = await searchParams;
  const language = locale === 'zh-CN' ? 'zh-CN' : 'en-US';
  const zh = language === 'zh-CN';
  const endpoint = (process.env.OPTIMUS_GATEWAY_URL || process.env.OPTIMUS_API_URL || 'http://localhost:8084').replace(/\/$/, '').replace(/\/api$/, '') + '/api';
  let result: ArticleListResponse | null = null;
  let failed = false;
  try { result = await createOptimusClient({ apiBaseUrl: endpoint, appId: 'mosaic-docs', timeout: 8000 }).article.list({ language, page: 1, pageSize: 5 }); }
  catch { failed = true; }
  return <div className="mx-auto max-w-4xl space-y-6 px-6 py-10">
    <div className="flex gap-4"><Link href="?locale=zh-CN">中文</Link><Link href="?locale=en-US">English</Link></div>
    <h1 className="text-3xl font-semibold">{zh ? '文章：管理、发布与 SDK 读取' : 'Articles: manage, publish and read through the SDK'}</h1>
    <p>{zh ? '在后台保存草稿、授权预览、发布或撤下。本页在服务端使用真实业务 SDK；每次加载读取当前已发布版本。' : 'Save a draft, use authorized preview, publish or withdraw in Administration. This page uses the actual business SDK on the server and reads the currently published version on each load.'}</p>
    <section className="space-y-3"><h2 className="text-xl font-semibold">{zh ? '实时 SDK 结果' : 'Live SDK results'} ({language})</h2>
      {failed ? <p role="alert">{zh ? '内容服务暂不可用，请刷新重试。' : 'The content service is unavailable. Reload to try again.'}</p> : <ul data-testid="sdk-article-results" className="divide-y rounded-lg border">{result?.items.length ? result.items.map(article => <li key={article.id} className="space-y-1 p-4"><Link className="font-medium underline" href={`/${language}/blog/${encodeURIComponent(article.slug)}`}>{article.title}</Link><p className="text-sm text-muted-foreground">{article.status} · {article.language}</p><p>{article.summary}</p></li>) : <li className="p-4">{zh ? '该语言暂无已发布文章。' : 'No published articles in this language.'}</li>}</ul>}
    </section>
    <pre className="overflow-x-auto rounded-lg bg-slate-950 p-4 text-sm text-slate-100">{`import { createOptimusClient } from '@optimus/client-sdk';

// Browsers: same-origin /api. Servers: your absolute API origin.
const client = createOptimusClient({ apiBaseUrl: '/api', appId: 'my-app' });
const articles = await client.article.list({ language: 'en-US', page: 1 });
const article = await client.article.getBySlug('hello', 'en-US');
// null only for HTTP 404. Catch network/5xx/invalid-response errors.`}</pre>
    <p>{zh ? '草稿不会进入公开结果；新草稿不会替换已发布版本。详情不存在返回 null，故障抛错，列表故障不伪装成空列表。SDK只合并进行中的相同读取，没有文章 TTL 缓存；读取完成后再次调用会查询服务端。SSR 需设置绝对 API 地址，CSR 可使用同源 /api。' : 'Drafts stay out of public results; new drafts do not replace a published version. Missing details return null, while outages throw. Failed lists never become empty results. Identical in-flight reads may share a request; completed reads have no article TTL cache. Configure an absolute API origin for SSR or same-origin /api for CSR.'}</p>
  </div>;
}
