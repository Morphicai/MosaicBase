# Mosaic Shell 伪代码推演

2026-10-17。依据[实施计划](implementation-plan.md)、[设计](design.md)、现有SDK和[原型](prototype/README.md)推演正式实现。下述接口是设计示意，辅助确定P1细节，不代表代码已实现或验收通过；正式任务保持未完成。

## 1. 实现收敛为四组

| 实现组 | 核心职责 | 原因 |
| --- | --- | --- |
| Shell/runtime | 加载入口、上下文、SDK实例与释放 | 一处处理机制，业务不重复管理MF |
| MF提供者 | 默认http/storage、词条/Auth/内容等factory | 稳定能力名与可替换实现分开 |
| 配置/API/后台 | 保存模块、应用映射和安全启动投影 | 管理配置不进入每次业务调用链 |
| 应用接入 | React/Node/Next接线、页面、数据与业务流程 | Shell保持无头，页面和框架生命周期归应用 |

```mermaid
flowchart LR
  C[后台保存映射] --> B[bootstrap配置]
  B --> S[启动器加载Shell MF]
  S --> M[按能力名查映射/创建SDK]
  M --> P[实际MF factory]
  P --> H[注入的http/storage]
  H --> API[Portal / Core / 业务API]
  UI[页面 getSdk / useSdk] --> M
```

## 2. 应用启动：先取配置，再加载Shell

以公开最小应用为例，bootstrap只含当前端、当前应用所需的代码描述：

```ts
const exampleBootstrap = {
  appId: 'website',
  target: 'browser',
  shell: 'shell-browser',
  bindings: {
    'platform.http': 'http-browser',
    'i18n.messages': 'i18n-default-browser',
  },
  modules: {
    'shell-browser': { key: 'shell-browser', target: 'browser', entry: '/mf/shell/browser/mf-manifest.json', expose: './runtime', enabled: true },
    'http-browser': { key: 'http-browser', target: 'browser', entry: '/mf/shell/browser/mf-manifest.json', expose: './http', enabled: true },
    'i18n-default-browser': { key: 'i18n-default-browser', target: 'browser', entry: '/mf/i18n/browser/mf-manifest.json', expose: './sdk', enabled: true },
  },
};

// 接入工具可以普通import；这里没有本地领域SDK实现。
import { createModuleLoader } from '@mosaic-base/shell/bootstrap';

const loader = createModuleLoader({ target: 'browser' });
const bootstrap = await readPublicBootstrap('website');
const { createShell } = await loader.load(bootstrap.modules[bootstrap.shell]);
const shell = await createShell({
  bootstrap,
  loadModule: loader.load,
  host: { fetch, apiBaseUrl: '/api', httpPolicies: {} },
});
```

`exampleBootstrap`只用于展示配置形状，运行使用读取到的`bootstrap`。`readPublicBootstrap`只调用普通配置API；MF加载器使用宿主的标准加载机制，不依赖尚未初始化的可替换HTTP能力，避免自举循环。

`loader.load`内部复用官方MF Runtime的register/load能力，按manifest取得生产者信息，不自己拼容器全局名。SDK实例不放在loader中；同一宿主复用代码加载器，用户状态另按作用域创建。例中的同一Shell产物可暴露runtime/http，配置仍能将http指向其他MF。

## 3. Shell：明确初始化基础能力

```ts
export async function createShell({ bootstrap, loadModule, host }) {
  let http, storage;
  const manager = createManager({
    bootstrap,
    loadModule,
    contextFor: (capability, signal) => {
      const common = { appId: bootstrap.appId, target: bootstrap.target, signal };
      if (capability === 'platform.http')
        return { ...common, fetch: host.fetch, apiBaseUrl: host.apiBaseUrl };
      if (capability === 'platform.storage')
        return { ...common, subject: host.subject, storageArea: host.storageArea };
      return {
        ...common,
        http: http?.forContext({ ...(host.httpPolicies?.[capability] ?? PUBLIC_HTTP), signal }),
        storage: storage?.scope(capability, { signal }),
        options: host.capabilityOptions?.[capability],
      };
    },
  });

  try {
    if (bootstrap.bindings['platform.http']) http = await manager.getSdk('platform.http');
    if (bootstrap.bindings['platform.storage']) storage = await manager.getSdk('platform.storage');
    return {
      getSdk: manager.getSdk,
      dispose: ({ forgetUser = false } = {}) => manager.dispose({
        beforeDispose: (capability, sdk) => {
          if (capability === 'platform.storage' && forgetUser) return sdk.clearUser();
        },
      }),
    };
  } catch (error) {
    await releaseKeepingOriginalError(manager, error);
    throw error;
  }
}
```

`PUBLIC_HTTP`表示不带用户凭据的公开请求策略；`subject`包含适用realmKey/userId，用于缓存分区。基础入口参数显式列出，不把整个host或Cookie透传给所有模块；结构化HTTP/存储契约在P1定义。这两处基础分支归Shell，不使管理器感知领域业务。

应用没有storage映射就不初始化storage；需要它的领域factory自己明确报缺失依赖。首版仅显式安排http→storage，其余领域关系由接入代码安排，不引入依赖求解。

`http.forContext`是同一请求机制的轻量视图：默认公开视图无Cookie/续期策略；认证视图由宿主针对所选能力显式提供凭据策略。它不在manager里写Auth分支，也不让每个领域SDK新建默认HTTP。Node策略对象只属于本次请求，不序列化到browser配置。

`forgetUser`是建议的显式释放选项：身份变化时清用户分区，普通同用户重启不清。缓存清理必须在storage自己的dispose之前执行，不能先销毁自定义适配器，再尝试调用其清理方法。

默认基础MF内部可保持很小，下面省略通用序列化/错误处理，KV细节可复用[原型存储](prototype/modules/storage.mjs)：

```ts
// HTTP MF：forContext返回共享机制上的请求视图，没有认证刷新逻辑。
export function createSdk({ fetch, apiBaseUrl }) {
  return {
    forContext(policy) {
      return {
        get: (path, options = {}) => fetchJson(fetch, resolveApiPath(apiBaseUrl, path), {
          method: 'GET',
          headers: policy.headers,
          credentials: policy.credentials ?? 'omit',
          signal: combineSignalsAndRequestTimeout(policy.signal, options.signal),
          cache: 'no-store',
        }),
        // post/put等相同方式接线，写操作不默认重放。
      };
    },
  };
}

// Storage MF（与HTTP为不同暴露文件）。
export function createSdk({ appId, subject, storageArea, signal: scopeSignal }) {
  const roots = scopedPrefixes(appId, subject?.realmKey, subject?.userId);
  return {
    scope: (capability, { signal } = {}) => createScopedKv(storageArea, roots, capability, signal ?? scopeSignal),
    clearUser: () => clearPrefix(storageArea, roots.currentUser),
  };
}
```

`resolveApiPath`限定调用预期API基址，不把附带Cookie的视图自动转发到任意绝对URL。HTTP保留真实状态/业务信封交给领域SDK验证。`createScopedKv`提供get/set/clear及显式forUser视图，区分公共前缀与realm/用户前缀、保留零值/TTL；已取消的领域视图拒绝旧读写，原始storage仍存活到自身释放。分区是生命周期机制，不是后端授权或不可信代码沙箱。

## 4. 管理器：一张任务表、创建顺序和结束状态

```ts
function createManager({ bootstrap, loadModule, contextFor, loadTimeoutMs = 10_000 }) {
  const jobs = new Map();
  const created = [];
  let closed = false;
  let disposal;

  async function getSdk(capability) {
    if (closed) throw new Error('SCOPE_CLOSED');
    if (jobs.has(capability)) return jobs.get(capability).result;
    const definition = resolveEnabledModule(bootstrap, capability);

    // runBounded是下面约定的有界任务辅助函数，不是新的运行框架。
    const job = runBounded(async signal => {
      const module = await loadModule(definition);
      signal.throwIfAborted();
      requireCallable(module.createSdk);
      const sdk = await module.createSdk(contextFor(capability, signal));
      requireSdkInstance(sdk);
      if (closed || signal.aborted) {
        await sdk.dispose?.();
        throw scopeClosedOrTimedOut();
      }
      created.push({ capability, sdk, job });
      return sdk;
    }, { timeoutMs: loadTimeoutMs });

    jobs.set(capability, job);
    job.result.catch(() => {
      // 旧尝试不能删除后来重试的任务。
      if (jobs.get(capability) === job) jobs.delete(capability);
    });
    return job.result;
  }

  function dispose({ beforeDispose } = {}) {
    if (disposal) return disposal;
    closed = true;
    const readyJobs = new Set(created.map(entry => entry.job));
    for (const job of jobs.values()) if (!readyJobs.has(job)) job.abort();
    // 已就绪实例逐个执行beforeDispose→取消自身任务→dispose。
    disposal = releaseInReverseOrder(created.splice(0), beforeDispose);
    jobs.clear();
    return disposal;
  }
  return { getSdk, dispose };
}
```

辅助函数必须落实的行为：

- `resolveEnabledModule`只做映射存在/启停/当前端检查，不做版本或完整接口校验。
- `runBounded`先建立任务再异步执行work，管理超时、取消和迟到结果；超时拒绝等待并废弃该任务，已经开始执行的远程JS不保证可停止。迟到SDK执行释放，不进入可用实例；异常有接收者，不产生未处理Promise。
- factory调用可检查，完整领域契约由类型和开发者接入测试保证；不运行全量结构/兼容断言。
- loader的失败manifest缓存和manager的失败实例分别处理；只在显式重试从未成功加载的远程时清失败加载状态，不热替换已成功模块。
- 释放返回同一结束任务。未完成初始化的任务先取消，已就绪的域SDK按逆序结束，再清当前用户缓存、取消并释放storage/http；不能提前取消foundation使清理操作失效。回调/释放错误收集后报告，其他资源仍释放。

这些是并发/资源生命周期要求，不能用一个`Promise.race`再无限等待旧任务来实现。管理器仍不关心文章、词条、Auth等领域方法。

## 5. 词条MF：保留现有业务语义

```ts
// 这是MF生产者内部import，不是消费应用绕过Shell导入SDK。
import { I18nSDK } from './internal/I18nSDK';

export function createSdk({ http, options }) {
  if (!http) throw missingCapability('platform.http');
  const sdk = new I18nSDK(http, { cacheTtlMs: options?.cacheTtlMs ?? 60_000 });
  return {
    load: (namespace, locale) => sdk.load(namespace, locale),
    t: (namespace, key, locale) => sdk.t(namespace, key, locale),
    clearCache: () => sdk.clearCache(),
    dispose: () => sdk.clearCache(),
  };
}
```

现有I18nSDK的信封/namespace/locale校验、TTL和在途缓存处理继续保留。构造依赖改成结构化HTTP接口并移除默认`new BaseHttpService()`。网络/服务错误仍抛给应用；显示内置提示文案与伪造一个成功SDK是两件不同的行为。

## 6. React：入口等待，组件正常使用

```tsx
import { ShellProvider, useSdk } from '@mosaic-base/shell/react';

function InteractiveRegion({ shell, initialMessages }) {
  return (
    <ShellProvider shell={shell} capabilities={['i18n.messages']}>
      <LanguagePanel initialMessages={initialMessages} />
    </ShellProvider>
  );
}

function LanguagePanel({ initialMessages }) {
  const messagesSdk = useSdk('i18n.messages');
  const [messages, setMessages] = useState(initialMessages);
  const latest = useRef(0);
  async function changeLanguage(locale) {
    const request = ++latest.current;
    const next = await messagesSdk.load('portal', locale);
    if (request === latest.current) setMessages(next);
  }
  // 应用负责语言URL、错误提示，以及卸载后废弃自己的在途结果。
  return <LanguageUi messages={messages} onLanguageChange={changeLanguage} />;
}
```

拟定正式包入口尚未发布。接入工具持有宿主的React Context，provider先取得能力再渲染组件；loading/error/retry实现复用原型思路。Hook只读已就绪实例，不在render里发起MF加载。类型按能力名称映射到契约，新领域可以声明扩展，不增加Shell静态导出。

Provider按交互区域放置；服务器正文可保持在其外部。加载可选偏好/交互能力时，不能用一个根级等待界面盖掉已经SSR出来的文章。示例省略具体UI、错误展示和卸载处理，它们由真实应用补齐。

## 7. Node/SSR：代码复用，实例按请求创建

```tsx
// 宿主启动：服务身份/grant/owner校验后读取，同批配置保留到进程结束。
const startup = await readNodeBootstrapWithServiceIdentity(APP_ID);
const loader = createModuleLoader({ target: 'node' });
const { createShell } = await loader.load(startup.node.shellDefinition);

async function PublicPage({ locale }) {
  const shell = await createShell({
    bootstrap: startup.node,
    loadModule: loader.load,
    host: publicRequestHost(), // 公开读取不带当前用户Cookie
  });
  try {
    const sdk = await shell.getSdk('i18n.messages');
    const messages = await sdk.load('portal', locale);
    return (
      <>
        <PublicContent messages={messages} />
        <BrowserEntry bootstrap={startup.browser} initialMessages={messages} />
      </>
    );
  } finally {
    await shell.dispose();
  }
}
```

示例先完成所有SDK取数，再只传普通数据给页面；后续组件不继续使用被释放的Shell。若采用继续消费SDK的流式渲染，释放必须绑定适用渲染/请求结束边界，不能直接照搬这个finally。

用户资料页用另一个请求上下文，仅对所选Auth能力配置本次Cookie；不把Cookie放到进程级loader、公共HTTP或browser bootstrap。返回的配置和首屏数据分别按允许字段传递，SDK实例不跨端序列化。完整Next production/水合仍须P1与P4真实验收。

## 8. 后台：保存选择，不执行远程代码

```ts
async function saveApplication(admin, appId, input) {
  requirePermission(admin, 'platform:service:write');
  const fields = parseAllowedApplicationFields(input);
  return db.transaction(async tx => {
    await validateModuleReferencesAndTargets(tx, fields);
    await tx.applications.save({ ...fields, appId });
    return { saved: true }; // 不表示当前浏览器/Node已生效
  });
}

async function nodeBootstrap(serviceIdentity, appId) {
  requireGrant(serviceIdentity, 'shell-config:read');
  return db.readTransaction(async tx => {
    const application = await readEnabledApplicationAndOwner(tx, appId);
    requireSameOwner(application.ownerServiceKey, serviceIdentity.key);
    const modules = await readReferencedModules(tx, application);
    return { node: projectNode(application, modules), browser: projectBrowser(application, modules) };
  });
}
```

请求体只接收允许字段；appId由路由确定，owner必须引用管理员有权配置的有效服务。模块存在、target、引用和URL形式是普通配置校验；保存不下载/执行代码、不做版本兼容判断。公开入口只返回browser投影，Node同次读取两端选择，无需持久化发布快照。

替换默认词条只修改`i18n.messages`的module key。browser手动刷新/重新启动应用读取新配置；Node重启宿主读取。运行实例不热换，故障时管理员手动改回并重启。

受控Node Auth Provider另由部署启动配置明确选择后加载并注册到现有Registry；后台Connection选择已注册driver，不从任意entry直接执行Auth代码。它与C端Auth SDK的选用是两个不同入口。

## 9. 身份变化：重建实例，继续使用本次配置

```ts
auth.onAuthStateChange((_event, state) => {
  if (state.status !== 'authenticated' && state.status !== 'anonymous') return;
  const next = { realmKey: state.realmKey, userId: state.user?.userId ?? null };
  if (sameSubject(next, current.subject)) return;

  transitions.enqueue(async () => {
    hideOldPrivateUi();
    unsubscribeOldAuth();
    await current.shell.dispose({ forgetUser: true });
    current = await startCurrentApplication({
      bootstrap: current.bootstrap, // 身份变化不顺带获取新的MF选择
      subject: next,
    });
    subscribeToNewAuthInstance(current);
    showReadyApplication(current);
  });
});
```

身份通知需合并/废弃过时任务，串行执行；示例中的queue由宿主实现，不能让较慢的旧重建覆盖最新身份。新Auth实例初始化后再次验证实际Session，不能把事件中的用户标识当后端授权证明。

真实字段是平台`userId`而非原型的`id`。`initializing/unavailable`不是已确认退出；会话临时不可用不应触发清缓存/重建循环。同用户续期不重建，realm或用户改变才处理身份范围。

每个Auth实例创建并持有自己的失效通道订阅/资源；现有AuthClient.dispose会关闭其通道，不能让新实例复用一个已关闭的全局通道。跨标签页仍只传播“重新验证”，不传Cookie/令牌。

## 10. 推演结论与实施检查点

主边界可以保持。P1需要把结构化transport、基础factory参数、超时/迟到结果与React接入做实；P2落实当前配置和权限；P3落实现有Auth语义与宿主身份切换，之后再迁移全站。

本次推演补充的关键细节是：公开/认证HTTP视图分开、缓存清理先于storage释放、身份重建复用当前映射、Auth初始化/故障不误判退出、通道资源随实例建立/结束。这些属于现有隔离/生命周期要求的具体实现，不引入版本、依赖求解或发布治理系统。

伪代码不能代替验证。正式实现必须继续覆盖并发请求、重复dispose、超时后factory迟到、重试与旧任务竞争、连续身份变化，以及真实Next SSR/水合；当前未声称这些新增正式路径已运行。
