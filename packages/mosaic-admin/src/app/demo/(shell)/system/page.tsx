import { Metadata } from "next";
import { Activity, Clock, DatabaseBackup, History, Plus, RefreshCw, RotateCw, ScanSearch, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DemoBadge, LegacyNote } from "@/components/demo-core";

export const metadata: Metadata = { title: "系统" };

const probeServices = [
  { key: "core", name: "Core", baseUrl: "http://localhost:8084", ok: true, latencyMs: 12, memoryMB: 180, uptime: "4d", loopP50Ms: 2 },
  { key: "portal", name: "Portal", baseUrl: "http://localhost:8086", ok: true, latencyMs: 9, memoryMB: 96, uptime: "4d", loopP50Ms: 2 },
  { key: "agent", name: "Agent", baseUrl: "http://localhost:8088", ok: true, latencyMs: 21, memoryMB: 140, uptime: "2d", loopP50Ms: 3 },
  { key: "partner", name: "合伙人服务", baseUrl: "http://localhost:8100", ok: false, latencyMs: null, memoryMB: null, uptime: null, loopP50Ms: null },
];

const registry = [
  { key: "optimus-api", name: "Core", scope: "-", gw: 1, base: "http://localhost:8084/api", entry: "-", perm: "-", trust: "一方", grants: 0, tools: 1, install: "-", enabled: true, builtin: true },
  { key: "agent-service", name: "Agent", scope: "-", gw: 1, base: "http://localhost:8088/api", entry: "-", perm: "-", trust: "一方", grants: 0, tools: 1, install: "-", enabled: true, builtin: true },
  { key: "partner-service", name: "合伙人服务", scope: "partner", gw: 1, base: "http://partner:8100/api", entry: "embed", perm: "partner-service:partner:read", trust: "三方", grants: 3, tools: 0, install: "已安装", enabled: true, builtin: false },
  { key: "marketing-service", name: "营销域", scope: "marketing", gw: 1, base: "http://marketing:8102/api", entry: "embed", perm: "marketing-service:marketing:read", trust: "二方", grants: 2, tools: 0, install: "已安装", enabled: true, builtin: false },
  { key: "order-service", name: "订单域", scope: "order", gw: 1, base: "http://order:8104/api", entry: "embed", perm: "order-service:order:read", trust: "三方", grants: 2, tools: 0, install: "失败", enabled: true, builtin: false },
];

const manifests = [
  { key: "partner-service", declared: "有声明", version: "v1", fingerprint: "1a2b3c4d", syncAt: "60s 前", resources: "3 个资源 / 9 个动作" },
  { key: "marketing-service", declared: "有声明", version: "v1", fingerprint: "4e5f6a7b", syncAt: "42s 前", resources: "2 个资源 / 6 个动作" },
  { key: "order-service", declared: "有声明 · 拉取失败", version: "v1", fingerprint: "8c9d0e1f", syncAt: "18 分钟前", resources: "—" },
];

const logs = [
  { time: "10-07 09:41", actor: "admin", action: "发布文章", detail: "认证接入：四种来源的取舍" },
  { time: "10-07 09:12", actor: "editor-01", action: "保存草稿", detail: "编辑器为什么换 Tiptap" },
  { time: "10-06 18:03", actor: "admin", action: "修改站点配置", detail: "主页标题（zh-CN）" },
];

const trustVariant = (t: string) => t === "三方" ? "destructive" as const : t === "二方" ? "secondary" as const : "default" as const;
const installVariant = (s: string) => s === "已安装" ? "default" as const : s === "失败" ? "destructive" as const : "secondary" as const;

export default function DemoSystem() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">系统</h2>
          <DemoBadge />
        </div>
        <Button size="sm" variant="outline"><RefreshCw className="size-3.5" />探测1 轮</Button>
      </div>
      <p className="text-sm text-muted-foreground">服务感知、目录登记、子应用 manifest、安装重装与操作日志。</p>
      <LegacyNote from="/service-ops + /sys/operation-log + /agent" coverage="感知卡/登记表/manifest 合成单页；重装属于子应用操作但与服务状态同源" />

      {/* 1. 按服务的感知卡（老后台 ServiceCard） */}
      <section className="space-y-3" aria-label="服务感知">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold">服务感知</h3>
          <span className="text-xs text-muted-foreground">每 15s 一轮探测</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {probeServices.map(s => (
            <Card key={s.key}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <span className={"inline-block size-2 rounded-full " + (s.ok ? "bg-emerald-500" : "bg-destructive")} aria-hidden />
                      {s.name}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{s.baseUrl}</p>
                  </div>
                  <Badge variant={s.ok ? "outline" : "destructive"}>{s.ok ? "正常" : "异常"}</Badge>
                </div>
                {s.ok ? (
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-muted-foreground">延迟</dt><dd className="mt-0.5 text-sm font-medium tabular-nums">{s.latencyMs}<span className="ml-0.5 text-muted-foreground">ms</span></dd></div>
                    <div><dt className="text-muted-foreground">内存</dt><dd className="mt-0.5 text-sm font-medium tabular-nums">{s.memoryMB}<span className="ml-0.5 text-muted-foreground">MB</span></dd></div>
                    <div><dt className="text-muted-foreground">运行</dt><dd className="mt-0.5 text-sm font-medium">{s.uptime}</dd></div>
                  </dl>
                ) : (
                  <p className="text-xs text-destructive">错误：连接超时</p>
                )}
                {s.ok && <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><ScanSearch className="size-3" />事件循环 p50 {s.loopP50Ms}ms</p>}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* 2. 服务登记表（老后台目录 Table） */}
      <section className="space-y-3" aria-label="服务登记">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold">服务登记（目录）</h3>
          <Button size="sm"><Plus className="size-4" />登记服务</Button>
        </div>
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  {["key", "服务名", "scope", "GW", "API 根", "入口", "权限", "信任", "授权", "工具", "安装", "启用", "操作"].map(h => (
                    <th key={h} className="whitespace-nowrap px-4 py-3 font-medium text-muted-foreground">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {registry.map(r => (
                  <tr key={r.key}>
                    <td className="px-4 py-3"><code className="text-xs">{r.key}</code></td>
                    <td className="px-4 py-3 font-medium">{r.name}</td>
                    <td className="px-4 py-3"><code className="text-xs text-muted-foreground">{r.scope}</code></td>
                    <td className="px-4 py-3 text-muted-foreground">v{r.gw}</td>
                    <td className="max-w-52 truncate px-4 py-3 text-xs text-muted-foreground">{r.base}</td>
                    <td className="px-4 py-3">{r.entry === "embed" ? <Badge variant="outline">embed</Badge> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="max-w-56 truncate px-4 py-3"><code className="text-xs">{r.perm}</code></td>
                    <td className="px-4 py-3"><Badge variant={trustVariant(r.trust)}>{r.trust}</Badge></td>
                    <td className="px-4 py-3 text-muted-foreground">{r.grants ? r.grants + " 项" : "无"}</td>
                    <td className="px-4 py-3">{r.tools ? <Wrench className="size-4 text-primary" aria-label="有 tools" /> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-4 py-3">{r.install === "-" ? <span className="text-muted-foreground">—</span> : <Badge variant={installVariant(r.install)}>{r.install}</Badge>}</td>
                    <td className="px-4 py-3"><span className={"inline-block size-2 rounded-full " + (r.enabled ? "bg-emerald-500" : "bg-muted-foreground")} aria-hidden /></td>
                    <td className="px-4 py-3">
                      {r.builtin ? (
                        <span className="text-xs text-muted-foreground">内置</span>
                      ) : r.install === "失败" ? (
                        <div className="flex items-center gap-1">
                          <Button size="xs" variant="outline">编辑</Button>
                          <Button size="xs" variant="outline"><RotateCw className="size-3" />重装</Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <Button size="xs" variant="outline">编辑</Button>
                          <Button size="xs" variant="destructive">下线</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">「内置」行不允许编辑/下线；「失败」行走 60s reconcile，可手动触发重装。信任级别：一方/二方/三方，三方默认无授权。</p>
      </section>

      {/* 3. manifest 自声明（老后台） */}
      <section className="space-y-3" aria-label="自声明 manifest">
        <h3 className="text-lg font-semibold">子应用自声明（manifest）</h3>
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  {["key", "声明", "协议/指纹", "资源与动作", "拉取"].map(h => (
                    <th key={h} className="whitespace-nowrap px-4 py-3 font-medium text-muted-foreground">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {manifests.map(m => (
                  <tr key={m.key}>
                    <td className="px-4 py-3"><code className="text-xs">{m.key}</code></td>
                    <td className="px-4 py-3">
                      {m.declared === "有声明" ? <Badge variant="outline">有声明</Badge>
                        : m.declared === "有声明 · 拉取失败" ? <Badge variant="secondary">有声明 · 拉取失败</Badge>
                        : <Badge variant="secondary">未声明</Badge>}
                    </td>
                    <td className="px-4 py-3"><code className="text-xs text-muted-foreground">{m.version} · {m.fingerprint}</code></td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{m.resources}</td>
                    <td className="px-4 py-3"><span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="size-3" />{m.syncAt}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">每 60s 拉一轮；当前状态拉不到只更新时间戳与原因，不清空上一版声明（避免把半年前的版本当成现状）。</p>
      </section>

      {/* 4. 智能助理控制台 */}
      <section className="space-y-3" aria-label="智能助理">
        <h3 className="text-lg font-semibold">智能助理（agent-service）</h3>
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">目标 → 执行 → 结果</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="rounded-md border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">输入：发布一篇介绍内容修改的文章到博客</p>
            <div className="space-y-2 text-sm">
              {[["content:article create", "草稿 be-501"], ["oss:upload", "cover.png"], ["content:article publish", "12 秒后"], ["agent:run finished", "耗时 8.2s"]].map(([cmd, out], i) => (
                <div key={i} className="flex items-start justify-between rounded-md bg-muted/20 px-3 py-2 font-mono text-xs">
                  <code>{cmd}</code><span className="text-muted-foreground">{out}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">工具只能由业务服务在代码里注册；Agent 不持有业务功能代码，只能调用已注册的工具端点。</p>
          </CardContent>
        </Card>
      </section>

      {/* 5. 操作日志 */}
      <section className="space-y-3" aria-label="操作日志">
        <h3 className="text-lg font-semibold">操作日志</h3>
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  {["时间", "操作者", "动作", "对象"].map(h => (
                    <th key={h} className="whitespace-nowrap px-4 py-3 font-medium text-muted-foreground">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {logs.map((l, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{l.time}</td>
                    <td className="px-4 py-3">{l.actor}</td>
                    <td className="px-4 py-3"><Badge variant="outline">{l.action}</Badge></td>
                    <td className="px-4 py-3 text-sm text-muted-foreground">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>

      {/* 6. 备份（低优先级但保留入口） */}
      <section className="space-y-3" aria-label="备份">
        <h3 className="text-lg font-semibold">备份</h3>
        <Card>
          <CardContent className="flex items-start gap-3 p-4 text-sm text-muted-foreground">
            <DatabaseBackup className="mt-0.5 size-4 shrink-0" />
            备份任务与恢复演练将在 T09 完整实施；体验态只保留入口。数据库/媒体/配置有三类来源；恢复需覆盖全部三类并在干净实例重新登录验证。
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
