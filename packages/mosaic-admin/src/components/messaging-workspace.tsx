"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, Inbox, Plus } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import { createDirectMessagingClient, type MessageResult } from "@mosaic-base/server-sdk/messaging";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { WorkspacePageHeading, WorkspaceSectionHeading } from "@/components/workspace-presentation";
import { SecretField, type SecretFieldSelection } from "@/components/secret-field";
import type { SecretBindingView } from "@/lib/secrets-management";
import { DEFAULT_MESSAGING_SECTION, MESSAGING_SECTIONS, messagingHref, type MessagingSection } from "@/lib/messaging-navigation";
import { formatMessagingCode, parseMessagingCode, type DirectMessage } from "@/lib/messaging-code";
import type {
  messagingWorkspace, MessageConnection, MessageDriver, MessageField, MessageDirectRoute, MessageRecord,
} from "@/lib/messaging-management";

type Workspace = Awaited<ReturnType<typeof messagingWorkspace>>;
type Translate = (zh: string, en: string) => string;
type Run = <T>(route: string, method: string, body?: unknown) => Promise<T | undefined>;
type MessagingActions = { t: Translate; busy: boolean; run: Run };
const muted = "text-sm text-muted-foreground";
const all = "__all";
const none = "__none";
const ActionError = createContext("");

function Field({ text, children }: { text: string; children: ReactNode }) {
  return <Label className="grid gap-1.5">{text}{children}</Label>;
}

function SelectField({ label, placeholder, options, ...props }: {
  label: string; placeholder?: string; options: { value: string; label: string }[];
} & Pick<React.ComponentProps<typeof Select>, "name" | "defaultValue" | "value" | "onValueChange" | "required">) {
  const id = useId();
  return <div className="grid min-w-0 gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Select {...props}>
      <SelectTrigger id={id} className="w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent position="popper" className="z-[60]">{options.map(option =>
        <SelectItem value={option.value} key={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}

function CheckField({ label, ...props }: { label: string } & React.ComponentProps<typeof Checkbox>) {
  const id = useId();
  return <div className="flex items-start gap-2"><Checkbox id={id} {...props} /><Label htmlFor={id} className="leading-snug">{label}</Label></div>;
}

function FormPopup({ title, trigger, busy, children }: {
  title: string; trigger: React.ReactElement; busy: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const error = useContext(ActionError);
  return <Dialog open={open} onOpenChange={next => {
    if (busy) return;
    setOpen(next);
  }}>
    <DialogTrigger asChild>{trigger}</DialogTrigger>
    <DialogContent aria-describedby={undefined} closeDisabled={busy} className="max-h-[85dvh] w-[min(94vw,42rem)] overflow-y-auto"
      onInteractOutside={event => event.preventDefault()}>
      <DialogHeader className="pr-6"><DialogTitle>{title}</DialogTitle></DialogHeader>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {children(() => setOpen(false))}
    </DialogContent>
  </Dialog>;
}

function ConfirmAction({ label, description, busy, disabled, onConfirm, t, destructive }: {
  label: string; description: string; busy: boolean; disabled?: boolean; onConfirm: () => void; t: Translate; destructive?: boolean;
}) {
  return <AlertDialog>
    <AlertDialogTrigger asChild><Button type="button" variant={destructive ? "outline" : "default"} disabled={busy || disabled}>{label}</Button></AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{label}</AlertDialogTitle><AlertDialogDescription>{description}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{t("取消", "Cancel")}</AlertDialogCancel>
        <AlertDialogAction variant={destructive ? "destructive" : "default"} disabled={busy} onClick={onConfirm}>{t("确认", "Confirm")}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <Card className="min-w-0"><WorkspaceSectionHeading title={title} actions={actions} /><CardContent className="grid min-w-0 gap-4">{children}</CardContent></Card>;
}

function MessageTable({ label, columns, children }: { label: string; columns: string[]; children: ReactNode }) {
  return <Table scrollLabel={label}>
    <TableHeader><TableRow>{columns.map(column => <TableHead key={column} className="px-3">{column}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{children}</TableBody>
  </Table>;
}

function ListBack({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <Button type="button" variant="ghost" size="sm" onClick={onClick}><ArrowLeft />{children}</Button>;
}

function EntryButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <Button type="button" variant="ghost" size="sm" className="-ml-2 max-w-64 justify-start" onClick={onClick} disabled={disabled}>
    <span className="truncate">{children}</span><ChevronRight className="text-muted-foreground" />
  </Button>;
}

function EnabledBadge({ enabled, t }: { enabled: boolean; t: Translate }) {
  return <Badge variant={enabled ? "default" : "secondary"}>{enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}</Badge>;
}

export function MessagingWorkspace({ data, permissions, zh, section, initialScene, initialMessage }: {
  data: Workspace; permissions: string[]; zh: boolean;
  section: MessagingSection; initialScene: string; initialMessage: string;
}) {
  const t: Translate = (cn, en) => zh ? cn : en;
  const can = (action: string) => permissions.some(code => matches(code, `platform:messaging:${action}`));
  const router = useRouter();
  const [requestPending, setRequestPending] = useState(false);
  const [refreshPending, startRefresh] = useTransition();
  const busy = requestPending || refreshPending;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const connection = data.connections.find(row => row.id === connectionId);
  const currentSection = MESSAGING_SECTIONS.find(item => item.key === section)!;

  const run: Run = async (route, method, body) => {
    setRequestPending(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/messaging/${route}`, { method, ...(body !== undefined ?
        { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.failureCode ?? result.message ?? result.error);
      const isTest = route.startsWith("direct/test/");
      if (method !== "GET" && !isTest && !route.endsWith("/refresh")) startRefresh(() => router.refresh());
      if (method !== "GET" && !isTest) setNotice(t("操作已完成", "Saved"));
      return result.data;
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      const messages: Record<string, string> = {
        MESSAGE_CONNECTION_VERIFY_REQUIRED: t("请先完成连接检查。", "Check the connection first."),
        MESSAGE_CONNECTION_PURPOSE_UNAVAILABLE: t("此连接的发送用途与当前配置不匹配。", "The connection configuration does not support this use."),
        MESSAGE_CONNECTION_UNAVAILABLE: t("连接已停用或不属于当前环境。", "Connection is disabled or belongs to another environment."),
        MESSAGE_DIRECT_ROUTE_UNCONFIGURED: t("请先设置该渠道的直发连接。", "Configure a direct-send connection for this channel first."),
        MESSAGE_DIRECT_ROUTE_CHANGED: t("直发设置已变更，请刷新后重试。", "Direct-send settings changed. Refresh and try again."),
        MESSAGE_DIRECT_CONNECTION_INCOMPATIBLE: t("请选择支持正文直发且启用业务通知的连接。", "Choose a connection that supports direct text and transactional sending."),
        MESSAGE_CREDENTIAL_DESTINATION_LOCKED: t("请为新的 SMTP 地址、端口或 TLS 模式创建连接。", "Create a connection for the new SMTP host, port or TLS mode."),
        MESSAGE_SECRET_REFERENCE_UNAVAILABLE: t("这条密钥在当前连接的环境中不可用。", "This secret is unavailable in the connection's environment."),
        MESSAGE_CREDENTIAL_UNAVAILABLE: t("凭据不可用，请检查绑定及当前环境的密钥值。", "Check the credential binding and the secret value for this environment."),
        MESSAGE_RECIPIENT_INVALID: t("收件人格式有误。", "Check the recipient format."),
        MESSAGE_IDEMPOTENCY_CONFLICT: t("内容已变更。请为新消息使用新的幂等键。", "The content changed. Use a new idempotency key for the new message."),
      };
      setError(messages[code] ?? t(`操作未完成（${code || "未知错误"}）`, `Action failed (${code || "unknown error"}).`));
      return undefined;
    } finally { setRequestPending(false); }
  };

  return <ActionError.Provider value={error}>
    <div className="grid min-w-0 gap-5">
      <nav aria-label={t("消息中心路径", "Message center breadcrumb")} className="flex items-center gap-2 text-sm">
        <Button asChild variant="link" size="sm" className="h-auto p-0 text-muted-foreground">
          <Link href={messagingHref(DEFAULT_MESSAGING_SECTION)}>{t("消息中心", "Message center")}</Link>
        </Button>
        <ChevronRight className="size-3 text-muted-foreground" aria-hidden />
        <span aria-current="page">{t(currentSection.zh, currentSection.en)}</span>
      </nav>
      <WorkspacePageHeading title={t(currentSection.zh, currentSection.en)} />
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <p role="status" className={muted}>{notice}</p>}
      {section === "providers" && (connection ? <Panel title={connection.name} actions={
        <ListBack onClick={() => { setConnectionId(""); setError(""); }}>{t("返回供应商列表", "Back to providers")}</ListBack>
      }>
        <ConnectionDetails connection={connection} data={data} t={t} can={can}
          canBindSecrets={permissions.some(held => matches(held, "platform:secrets:bind"))} busy={busy} run={run} />
      </Panel> : <Panel title={t("供应商连接", "Provider connections")} actions={can("connection") &&
        <FormPopup title={t("新增连接", "New connection")} busy={busy}
          trigger={<Button><Plus />{t("新增连接", "New connection")}</Button>}>
          {close => <ConnectionForm data={data} t={t} run={run} busy={busy} onSaved={id => { close(); setConnectionId(id); }} />}
        </FormPopup>}>
        {data.connections.length ? <MessageTable label={t("供应商连接列表", "Provider connections list")}
          columns={[t("连接", "Connection"), t("驱动与渠道", "Driver and channel"), t("环境", "Environment"), t("状态", "Status"), t("最近检查", "Last check")]}>
          {data.connections.map(row => {
            const driver = data.drivers.find(item => item.key === row.driverKey);
            return <TableRow key={row.id}>
              <TableCell className="px-3"><EntryButton onClick={() => setConnectionId(row.id)}>{row.name}</EntryButton></TableCell>
              <TableCell className="px-3">{driver?.label ?? row.driverKey}{driver && ` · ${channelLabel(driver.channel, t)}`}</TableCell>
              <TableCell className="px-3">{row.environment}</TableCell>
              <TableCell className="px-3"><EnabledBadge enabled={row.enabled} t={t} /></TableCell>
              <TableCell className="px-3"><span>{checkLabel(row, t)}</span>
                {row.checkedAt && <p className={muted}>
                  {new Intl.DateTimeFormat(zh ? "zh-CN" : "en-US", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" }).format(new Date(row.checkedAt))} UTC
                </p>}</TableCell>
            </TableRow>;
          })}
        </MessageTable> : <EmptyState icon={<Inbox />} title={t("还没有供应商连接", "No provider connections yet")} />}
      </Panel>)}
      {section === "send" && <DirectSendingPanel data={data} t={t} can={can} busy={busy} run={run} />}
      {section === "records" && <RecordsPanel key={`${initialScene}:${initialMessage}`} sceneKey={initialScene} messageId={initialMessage} data={data} t={t} busy={busy} run={run} />}
    </div>
  </ActionError.Provider>;
}

function DirectSendingPanel({ data, t, can, busy, run }: MessagingActions & { data: Workspace; can: (action: string) => boolean }) {
  const [channel, setChannel] = useState<DirectMessage["channel"]>("email");
  const route = data.directRoutes.find(row => row.channel === channel);
  if (!route) return null;
  const connection = data.connections.find(row => row.id === route.connectionId);
  const eligible = data.connections.filter(row => row.environment === route.environment && row.enabled && isConnectionChecked(row) &&
    row.purposes.includes("transactional") && data.drivers.some(driver =>
      driver.key === row.driverKey && driver.channel === route.channel &&
      (driver.templateMode === "rendered" || driver.channel === "sms")));
  const ready = eligible.some(row => row.id === route.connectionId);
  const driver = data.drivers.find(row => row.key === connection?.driverKey);

  return <Panel title={can("test") ? t("发送测试消息", "Send a test message") : t("直发连接", "Direct-send connection")}>
    <div className="grid items-end gap-4 sm:grid-cols-2">
      <SelectField label={t("渠道", "Channel")} value={channel} onValueChange={value => setChannel(value === "sms" ? "sms" : "email")}
        options={data.directRoutes.map(row => ({ value: row.channel, label: channelLabel(row.channel, t) }))} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <p className={muted}>{t("默认连接", "Default connection")} · {route.environment}</p>
          <p className="break-words text-sm font-medium">{connection?.name ?? t("未配置", "Unconfigured")}{driver && ` · ${driver.label}`}
            {connection && !ready && <Badge variant="secondary" className="ml-2">{t("暂不可用", "Unavailable")}</Badge>}
          </p>
        </div>
        {can("connection") && <FormPopup key={channel} title={t("设置默认连接", "Set default connection")} busy={busy}
          trigger={<Button variant="outline" size="sm">{t("设置连接", "Set connection")}</Button>}>
          {close => <form className="grid gap-3" onSubmit={async event => {
            event.preventDefault();
            const id = new FormData(event.currentTarget).get("connectionId");
            if (await run(`direct/routes/${channel}`, "PATCH", { revision: route.revision, connectionId: id === none ? null : id })) close();
          }}>
            <SelectField label={t("默认连接", "Default connection")} name="connectionId" defaultValue={ready && route.connectionId ? route.connectionId : none}
              options={[{ value: none, label: t("未配置", "Unconfigured") }, ...eligible.map(row => ({ value: row.id, label: row.name }))]} />
            <p className={muted}>{t("此连接也用于应用通过 SDK 提交的新消息。", "This connection also handles new messages sent by applications through the SDK.")}</p>
            <div><Button disabled={busy}>{t("保存", "Save")}</Button></div>
          </form>}
        </FormPopup>}
      </div>
    </div>
    {!ready && <Alert><AlertDescription>
      {t("请先启用一条支持直发的连接，再为此渠道设为默认。", "Enable a direct-send connection and set it as the default for this channel.")}
      <Button asChild variant="link" size="sm" className="w-fit px-0"><Link href={messagingHref("providers")}>{t("管理供应商", "Manage providers")}</Link></Button>
    </AlertDescription></Alert>}
    {can("test") && <DirectCompose key={channel} channel={channel} approved={driver?.templateMode === "approved"} ready={ready} t={t} busy={busy} run={run} canReadRecords={can("records")} />}
  </Panel>;
}

function DirectCompose({ channel, approved, ready, canReadRecords, t, busy, run }: MessagingActions & {
  channel: DirectMessage["channel"]; approved: boolean; ready: boolean; canReadRecords: boolean;
}) {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [signature, setSignature] = useState("");
  const [variables, setVariables] = useState("");
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(false);
  const [result, setResult] = useState<MessageResult>();
  const sdk = createDirectMessagingClient((selected, input) =>
    run<MessageResult>(`direct/test/${selected}`, "POST", input));
  const submission = useRef<{ content: string; key: string } | null>(null);
  const email = channel === "email";

  function parseVariables(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(variables.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, String(value)])) as Record<string, string>;
    } catch { return {}; }
  }

  function formCall(): DirectMessage {
    const commit = (fields: Record<string, unknown>): string => {
      const content = JSON.stringify(fields);
      let entry = submission.current;
      if (!entry || entry.content !== content) { entry = { content, key: crypto.randomUUID() }; submission.current = entry; }
      return entry.key;
    };
    if (email) {
      const fields = { to, subject, text };
      return { channel: "email", input: { ...fields, idempotencyKey: commit(fields) } };
    }
    if (approved) {
      const fields = { to, templateId, signature, variables: parseVariables() };
      return { channel: "sms", input: { ...fields, idempotencyKey: commit(fields) } };
    }
    const fields = { to, text };
    return { channel: "sms", input: { ...fields, idempotencyKey: commit(fields) } };
  }

  async function submit(message: DirectMessage) {
    setResult(await (message.channel === "email" ? sdk.sendEmail(message.input) : sdk.sendSms(message.input)));
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(formCall());
  }

  function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = parseMessagingCode(code, channel);
    setCodeError(!message);
    if (!message) { setResult(undefined); return; }
    void submit(message);
  }

  return <>
    <Tabs defaultValue="form" onValueChange={mode => {
      if (mode === "code" && !code) { setCodeError(false); setCode(formatMessagingCode(formCall())); }
    }}>
      <TabsList aria-label={t("发送方式", "Send mode")}>
        <TabsTrigger value="form" disabled={busy}>{t("表单", "Form")}</TabsTrigger>
        <TabsTrigger value="code" disabled={busy}>{t("SDK 代码", "SDK code")}</TabsTrigger>
      </TabsList>
      <TabsContent value="form">
        <form className="grid gap-4" onSubmit={submitForm}>
          <Field text={email ? t("收件邮箱", "Recipient email") : t("收件手机号", "Recipient phone")}>
            <Input required type={email ? "email" : "tel"} placeholder={email ? "name@example.com" : "+…"} value={to}
              maxLength={email ? 254 : 16} pattern={email ? undefined : String.raw`\+[1-9][0-9]{7,14}`}
              onChange={event => { setTo(event.target.value); setCode(""); }} />
          </Field>
          {email && <Field text={t("邮件主题", "Email subject")}><Input maxLength={240} required value={subject}
            onChange={event => { setSubject(event.target.value); setCode(""); }} /></Field>}
          {approved ? <>
            <Field text={t("模板编号", "Template ID")}><Input maxLength={80} required value={templateId}
              onChange={event => { setTemplateId(event.target.value); setCode(""); }} /></Field>
            <Field text={t("短信签名", "SMS signature")}><Input maxLength={80} required value={signature}
              onChange={event => { setSignature(event.target.value); setCode(""); }} /></Field>
            <Field text={t("模板变量 (JSON 对象)", "Template variables (JSON object)")}>
              <Textarea className="font-mono" maxLength={4000} value={variables} placeholder={"{\"code\": \"123456\"}"}
                onChange={event => { setVariables(event.target.value); setCode(""); }} /></Field>
          </> : <Field text={t("正文", "Body")}><Textarea maxLength={email ? 32_768 : 1600} required value={text}
            onChange={event => { setText(event.target.value); setCode(""); }} /></Field>}
          <div><Button disabled={busy || !ready}>{t("发送测试消息", "Send test message")}</Button></div>
        </form>
      </TabsContent>
      <TabsContent value="code">
        <form className="grid gap-3" onSubmit={submitCode}>
          <Field text={t("SDK 调用", "SDK call")}><Textarea className="min-h-48 font-mono" spellCheck={false} autoCapitalize="off"
            maxLength={225_000} value={code} onChange={event => { setCode(event.target.value); setCodeError(false); }}
            aria-invalid={codeError} aria-describedby="messaging-code-help" required /></Field>
          <p id="messaging-code-help" className={muted}>
            {t("编辑一条 SDK 调用，参数使用 JSON 对象。再次执行相同内容会复用原记录。", "Edit one SDK call using a JSON object for its arguments. Re-running the same request reuses its delivery record.")}
          </p>
          {codeError && <p role="alert" className="text-sm text-destructive">
            {email
              ? t("请填写一条 mosaic.sendEmail 调用，包含 to、subject、text 和 idempotencyKey。", "Enter one mosaic.sendEmail call with to, subject, text, and idempotencyKey.")
              : approved
                ? t("请填写一条 mosaic.sendSms 调用，包含 to、templateId、signature、variables 和 idempotencyKey。", "Enter one mosaic.sendSms call with to, templateId, signature, variables, and idempotencyKey.")
                : t("请填写一条 mosaic.sendSms 调用，包含 to、text 和 idempotencyKey。", "Enter one mosaic.sendSms call with to, text, and idempotencyKey.")}
          </p>}
          <div><Button disabled={busy || !ready}>{t("运行并试发", "Run and send test")}</Button></div>
        </form>
      </TabsContent>
    </Tabs>
    {result && <div className="flex flex-wrap items-center gap-2">
      <Badge variant={result.state === "failed" ? "destructive" : "secondary"} role="status">{deliveryStateLabel(result.state, t)}</Badge>
      {canReadRecords && <Button asChild variant="link"><Link href={messagingHref("records", { message: result.messageId })}>
        {t("查看记录", "View record")}
      </Link></Button>}
    </div>}
  </>;
}

function ConnectionDetails({ connection, data, t, can, canBindSecrets, busy, run }: MessagingActions & {
  connection: MessageConnection; data: Workspace; can: (action: string) => boolean; canBindSecrets: boolean;
}) {
  const driver = data.drivers.find(item => item.key === connection.driverKey);
  const dependents = data.scenes.filter(row => row.enabled && row.connectionId === connection.id);
  return <>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <EnabledBadge enabled={connection.enabled} t={t} />
      <span className={muted}>{driver?.label ?? connection.driverKey} · {connection.environment}</span>
      <span className={muted}>{checkLabel(connection, t)} · {connection.credentialsConfigured ? t("凭据已配置", "Credentials configured") : t("尚无凭据", "Credentials missing")}</span>
    </div>
    {dependents.length > 0 && <p className={muted}>{t("此连接还用于", "Also used for")} · {dependents.map(row => row.name).join(" · ")}</p>}
    <div className="flex flex-wrap items-center gap-2">
      {can("connection") && <>
        <Button variant="outline" disabled={busy} onClick={() => run(`connections/${connection.id}/check`, "POST", { revision: connection.revision })}>
          {t("检查配置", "Check configuration")}
        </Button>
        <ConfirmAction t={t} busy={busy} destructive={connection.enabled} disabled={!connection.enabled && !isConnectionChecked(connection)}
          label={connection.enabled ? t("停用连接", "Disable connection") : t("启用连接", "Enable connection")}
          description={connection.enabled ? t("通过此连接发送的新消息将暂时停止。", "New messages through this connection will stop.") :
            t("启用后，此连接可用于试发和发送新消息。", "This connection will be available for test sends and new messages.")}
          onConfirm={() => { void run(`connections/${connection.id}`, "PATCH", { revision: connection.revision, enabled: !connection.enabled }); }} />
      </>}
      {can("connection") && <FormPopup title={t("编辑连接", "Edit connection")} busy={busy}
        trigger={<Button variant="outline">{t("编辑设置", "Edit settings")}</Button>}>
        {close => <ConnectionForm data={data} row={connection} t={t} run={run} busy={busy} onSaved={close} />}
      </FormPopup>}
      {can("credential") && <CredentialForm key={connection.id} row={connection} driver={driver}
        canBindSecrets={canBindSecrets} t={t} run={run} busy={busy} />}
      {driver?.signedReceipt && <ReceiptForm row={connection} t={t} canWrite={can("credential")}
        canBindSecrets={canBindSecrets} busy={busy} run={run} />}
    </div>
  </>;
}

function ConnectionForm({ data, row, t, run, busy, onSaved }: { data: Workspace; row?: MessageConnection; t: Translate; run: Run; busy: boolean; onSaved: (id: string) => void }) {
  const [driverKey, setDriver] = useState(row?.driverKey ?? data.drivers[0]?.key ?? "");
  const driver = data.drivers.find(item => item.key === driverKey);
  const fields = driver?.fields.filter(field => field.type !== "secret") ?? [];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const patch = { name: form.get("name"), purposes: form.getAll("purpose"), settings: parseDriverFields(fields, form) };
    const result = await run<MessageConnection>(row ? `connections/${row.id}` : "connections", row ? "PATCH" : "POST",
      row ? { ...patch, revision: row.revision } : { ...patch, driverKey, environment: form.get("environment") || "default" });
    if (result) onSaved(result.id);
  }
  return <form onSubmit={submit} className="mt-3 grid gap-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <Field text={t("连接名称", "Connection name")}><Input name="name" required maxLength={64} defaultValue={row?.name} /></Field>
      {!row && <SelectField label={t("驱动", "Driver")} value={driverKey} onValueChange={setDriver}
        options={data.drivers.map(item => ({ value: item.key, label: item.label }))} />}
      {!row && <Field text={t("环境", "Environment")}><Input name="environment" defaultValue="default" pattern="[a-z][a-z0-9-]{0,62}" required /></Field>}
      {fields.map(field => <DriverField key={`${driverKey}:${field.key}`}
        field={driverKey === "resend" && field.key === "trackingDisabled"
          ? { ...field, label: t("发件域已关闭打开和点击追踪", field.label) } : field} value={row?.settings[field.key]} />)}
    </div>
    <div className="flex flex-wrap gap-4 text-sm">
      <CheckField label={t("业务通知", "Transactional")} name="purpose" value="transactional" defaultChecked={row?.purposes.includes("transactional") ?? true} />
      <CheckField label={t("认证", "Authentication")} name="purpose" value="authentication" defaultChecked={row?.purposes.includes("authentication")} />
    </div>
    <div><Button disabled={busy || !driver}>{row ? t("保存候选设置", "Save candidate settings") : t("创建连接", "Create connection")}</Button></div>
  </form>;
}

function CredentialForm({ row, driver, canBindSecrets, t, run, busy }: {
  row: MessageConnection; driver?: MessageDriver; canBindSecrets: boolean; t: Translate; run: Run; busy: boolean;
}) {
  const secrets = driver?.fields.filter(field => field.type === "secret") ?? [];
  if (!secrets.length) return null;
  const title = row.credentialsConfigured ? t("轮换凭据", "Rotate credentials") : t("配置凭据", "Set credentials");
  return <FormPopup title={title} busy={busy} trigger={<Button variant="outline">{title}</Button>}>
    {close => <ConnectionSecretForm row={row} purpose="credentials" fields={secrets} canBindSecrets={canBindSecrets}
      t={t} run={run} busy={busy} close={close} />}
  </FormPopup>;
}

/** 通用密钥字段的受控用法：选择先暂存，随连接修订一起提交到消息中心的事务里。 */
function ConnectionSecretForm({ row, purpose, fields, canBindSecrets, t, run, busy, close }: MessagingActions & {
  row: MessageConnection; purpose: "credentials" | "receipt";
  fields: readonly Pick<MessageField, "key" | "label" | "required">[]; canBindSecrets: boolean; close: () => void;
}) {
  const [bindings, setBindings] = useState<Record<string, SecretBindingView> | null>(null);
  const [selection, setSelection] = useState<Record<string, SecretFieldSelection | null>>({});
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const params = new URLSearchParams({ ownerType: "message-connection", ownerId: row.id, env: row.environment });
        const response = await fetch(`/api/secrets/bindings?${params}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const { data } = await response.json() as { data: SecretBindingView[] };
        if (!controller.signal.aborted) setBindings(Object.fromEntries((data ?? []).map(binding => [binding.field, binding])));
      } catch { if (!controller.signal.aborted) setBindings({}); }
    })();
    return () => controller.abort();
  }, [row.id, row.environment, purpose]);

  if (!canBindSecrets) return <p role="status" className={muted}>{t("配置凭据需要密钥绑定权限。", "Configuring credentials requires the secret binding permission.")}</p>;
  if (bindings === null) return <p role="status" className={muted}>{t("正在加载已绑定密钥…", "Loading bound secrets…")}</p>;
  return <form className="grid gap-4" onSubmit={async event => {
    event.preventDefault();
    const credentials: Record<string, SecretFieldSelection> = Object.fromEntries(fields.flatMap(({ key }) => {
      const value = selection[key];
      // The messaging route accepts a ref or a named value. Keep group/key/label from the naming dialog.
      const submitted = value === undefined || value === null ? undefined : value;
      return submitted === undefined ? [] : [[key, submitted] as [string, SecretFieldSelection]];
    }));
    if (!Object.keys(credentials).length) { setMessage(t("请先选择或输入至少一项。", "Choose or enter at least one secret first.")); return; }
    const data = purpose === "credentials" ? { credentials } : { signingSecret: credentials.signingSecret };
    const saved = await run<MessageConnection>(`connections/${row.id}/${purpose}`, "POST", { revision: row.revision, ...data });
    if (saved) close();
  }}>
    <p className={muted}>{t("使用环境", "Environment")} · {row.environment === "default" ? t("默认", "Default") : row.environment}</p>
    {fields.map(field => <SecretField key={field.key} mode="controlled" ownerType="message-connection" ownerId={row.id} field={field.key}
      env={row.environment} label={field.label} required={field.required} binding={bindings[field.key] ?? null}
      onChange={value => setSelection(current => ({ ...current, [field.key]: value }))} t={t} />)}
    {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
    <div><Button disabled={busy}>{purpose === "credentials" ? t("写入凭据", "Save credentials") : t("保存签名密钥", "Save signing secret")}</Button></div>
  </form>;
}


function DriverField({ field, value }: { field: MessageField; value?: string | number | boolean }) {
  if (field.type === "select") return <SelectField label={field.label} name={field.key} defaultValue={String(value ?? (field.required ? "" : none))}
    placeholder={field.label} required={field.required} options={[
      ...(field.required ? [] : [{ value: none, label: "—" }]),
      ...(field.choices ?? []).map(choice => ({ value: choice, label: choice })),
    ]} />;
  if (field.type === "boolean") return <CheckField label={field.label} name={field.key} defaultChecked={value === true} />;
  return <Field text={field.label}><Input name={field.key} defaultValue={typeof value === "boolean" ? undefined : value}
    required={field.required} type={field.type === "secret" ? "password" : field.type === "integer" ? "number" : "text"}
    min={field.min} max={field.max} autoComplete={field.type === "secret" ? "new-password" : undefined} /></Field>;
}

function parseDriverFields(fields: MessageField[], form: FormData) {
  return Object.fromEntries(fields.flatMap<readonly [string, string | number | boolean]>(field => {
    const value = form.get(field.key);
    if (field.type === "boolean") return [[field.key, value !== null] as const];
    if (typeof value !== "string" || !value || (field.type === "select" && value === none)) return [];
    return [[field.key, field.type === "integer" ? Number(value) : value] as const];
  }));
}

function checkLabel(row: MessageConnection, t: Translate) {
  if (row.checkState === "verified") return t("供应商检查通过", "Provider check passed");
  if (row.checkState === "configuration-valid") return t("配置校验通过", "Configuration valid");
  if (row.checkState === "failed") return t("配置检查未通过", "Configuration check failed");
  return t("尚未检查", "Unchecked");
}

function isConnectionChecked(row: MessageConnection) {
  return row.checkState === "verified" || row.checkState === "configuration-valid";
}

function channelLabel(channel: string, t: Translate) { return channel === "email" ? t("邮件", "Email") : t("短信", "SMS"); }

function ReceiptForm({ row, t, canWrite, canBindSecrets, busy, run }: {
  row: MessageConnection; t: Translate; canWrite: boolean; canBindSecrets: boolean; busy: boolean; run: Run;
}) {
  const title = t("供应商回执", "Provider receipts");
  return <FormPopup title={title} busy={busy} trigger={<Button variant="outline">{title}</Button>}>
    {close => <div className="grid gap-3">
      <p className={muted}>{row.receiptsConfigured ? t("签名密钥已配置", "Signing secret configured") : t("尚无签名密钥", "Signing secret missing")}</p>
      {row.receiptUrl ? <Field text={t("回执地址", "Receipt URL")}><Input value={row.receiptUrl} readOnly /></Field>
        : <p className={muted}>{t("配置公网 HTTPS 地址后可查看回执地址。", "Configure the public HTTPS origin to get the receipt URL.")}</p>}
      {canWrite && <ConnectionSecretForm row={row} purpose="receipt" canBindSecrets={canBindSecrets} t={t} run={run} busy={busy} close={close}
        fields={[{ key: "signingSecret", label: t("回执签名密钥", "Receipt signing secret"), required: true }]} />}
    </div>}
  </FormPopup>;
}

const deliveryStates = ["received", "accepted", "delivered", "failed", "unknown"];
function deliveryStateLabel(state: string, t: Translate) {
  const labels: Record<string, string> = {
    received: t("已接收", "Received"), accepted: t("供应商已受理", "Provider accepted"),
    delivered: t("已送达", "Delivered"), failed: t("失败", "Failed"), unknown: t("结果未知", "Unknown"),
  };
  return labels[state] ?? state;
}

function recordsQuery(sceneKey: string) {
  return new URLSearchParams(sceneKey ? { sceneKey } : undefined);
}

function localDateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type RecordList = { records: MessageRecord[]; total: number };

function RecordsPanel({ data, sceneKey, messageId, t, busy, run }: {
  data: Workspace; sceneKey: string; messageId: string; t: Translate; busy: boolean; run: Run;
}) {
  const [result, setResult] = useState<RecordList>();
  const [detail, setDetail] = useState<MessageRecord>();
  const [query, setQuery] = useState(() => recordsQuery(sceneKey));
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const params = recordsQuery(sceneKey);
    params.set("page", "1");
    async function read<T>(route: string): Promise<T> {
      const response = await fetch(`/api/messaging/${route}`, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      return (await response.json()).data;
    }
    const list = read<RecordList>(`records?${params}`).then(setResult);
    const selected = messageId ? read<MessageRecord>(`records/${messageId}`).then(setDetail) : Promise.resolve();
    void Promise.allSettled([list, selected]).then(results => {
      if (controller.signal.aborted) return;
      setLoadFailed(results.some(result => result.status === "rejected"));
      setLoading(false);
    });
    return () => controller.abort();
  }, [sceneKey, messageId]);

  async function load(params: URLSearchParams, next: number) {
    const filter = new URLSearchParams(params);
    filter.set("page", String(next));
    const response = await run<RecordList>(`records?${filter}`, "GET");
    if (response) { setQuery(params); setPage(next); setResult(response); setLoadFailed(false); }
  }

  if (detail) return <Panel title={t("发送详情", "Delivery details")}
    actions={<ListBack onClick={() => setDetail(undefined)}>{t("返回发送记录", "Back to delivery records")}</ListBack>}>
    <DeliveryDetails detail={detail} data={data} t={t} busy={busy} run={run} onUpdated={updated => {
      setDetail(updated);
      setResult(current => current && { ...current, records: current.records.map(row => row.messageId === updated.messageId ? updated : row) });
    }} />
  </Panel>;

  return <Panel title={t("发送记录", "Delivery records")}>
    <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={event => {
      event.preventDefault();
      const params = new URLSearchParams();
      for (const [key, input] of new FormData(event.currentTarget)) {
        if (typeof input !== "string" || !input.trim() || (key !== "application" && input === all)) continue;
        params.set(key, key === "from" || key === "to" ? new Date(input).toISOString() : input.trim());
      }
      void load(params, 1);
    }}>
      <Field text={t("应用键", "Application key")}><Input name="application" defaultValue={query.get("application") ?? ""} /></Field>
      <SelectField label={t("渠道", "Channel")} name="channel" defaultValue={query.get("channel") ?? all}
        options={[{ value: all, label: t("全部", "All") }, ...["email", "sms"].map(value => ({ value, label: channelLabel(value, t) }))]} />
      <SelectField label={t("供应商", "Provider")} name="driver" defaultValue={query.get("driver") ?? all}
        options={[{ value: all, label: t("全部", "All") }, ...data.drivers.map(row => ({ value: row.key, label: row.label }))]} />
      <SelectField label={t("状态", "Status")} name="state" defaultValue={query.get("state") ?? all}
        options={[{ value: all, label: t("全部", "All") }, ...deliveryStates.map(value => ({ value, label: deliveryStateLabel(value, t) }))]} />
      <Field text={t("起始时间", "From")}><Input name="from" type="datetime-local" defaultValue={localDateTime(query.get("from"))} /></Field>
      <Field text={t("结束时间", "To")}><Input name="to" type="datetime-local" defaultValue={localDateTime(query.get("to"))} /></Field>
      <div className="self-end"><Button disabled={busy || loading}>{t("查询", "Search")}</Button></div>
    </form>
    {loading && <p role="status" className={muted}>{t("正在加载发送记录…", "Loading delivery records…")}</p>}
    {loadFailed && <p role="alert" className="text-sm text-destructive">{t("发送记录加载失败，请重新查询。", "Could not load delivery records. Search again to retry.")}</p>}
    {result?.records.length ? <MessageTable label={t("发送记录列表", "Delivery records list")}
      columns={[t("时间", "Time"), t("消息与收件人", "Message and recipient"), t("渠道", "Channel"), t("类型", "Type"), t("状态", "Status")]}>
      {result.records.map(row => {
        const scene = data.scenes.find(item => item.sceneKey === row.sceneKey);
        const channel = row.channel ?? scene?.channel;
        return <TableRow key={row.messageId}>
          <TableCell className="px-3">{new Date(row.createdAtMs).toLocaleString()}</TableCell>
          <TableCell className="px-3"><EntryButton disabled={busy} onClick={async () => {
            const record = await run<MessageRecord>(`records/${row.messageId}`, "GET");
            if (record) setDetail(record);
          }}>{row.mode === "direct" ? t("直接发送", "Direct send") : scene?.name ?? row.sceneKey}</EntryButton><p className={muted}>{row.maskedRecipient}</p></TableCell>
          <TableCell className="px-3">{channel ? channelLabel(channel, t) : "—"}</TableCell>
          <TableCell className="px-3">{row.origin === "test" ? t("试发", "Test") : t("正式发送", "Live")}</TableCell>
          <TableCell className="px-3"><Badge variant={row.state === "failed" ? "destructive" : "secondary"}>{deliveryStateLabel(row.state, t)}</Badge></TableCell>
        </TableRow>;
      })}
    </MessageTable> : result && <EmptyState icon={<Inbox />} title={t("没有符合条件的发送记录", "No matching deliveries")} />}
    {(result?.total ?? 0) > 25 && <div className="flex items-center gap-2">
      <Button variant="outline" onClick={() => load(query, page - 1)} disabled={busy || page < 2}>{t("上一页", "Previous")}</Button>
      <span className={muted}>{page}</span>
      <Button variant="outline" onClick={() => load(query, page + 1)} disabled={busy || page * 25 >= (result?.total ?? 0)}>{t("下一页", "Next")}</Button>
    </div>}
  </Panel>;
}

function DeliveryDetails({ detail, data, t, busy, run, onUpdated }: MessagingActions & {
  detail: MessageRecord; data: Workspace; onUpdated: (record: MessageRecord) => void;
}) {
  const connection = data.connections.find(row => row.id === detail.connectionId);
  const driver = data.drivers.find(row => row.key === connection?.driverKey);
  const template = data.templates.find(row => row.id === detail.templateRevision);
  return <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={detail.state === "failed" ? "destructive" : "secondary"}>{deliveryStateLabel(detail.state, t)}</Badge>
        <span className={muted}>{detail.maskedRecipient}</span>
      </div>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className={muted}>{t("消息 ID", "Message ID")}</dt><dd className="break-all font-mono">{detail.messageId}</dd></div>
        <div><dt className={muted}>{t("连接", "Connection")}</dt><dd>{connection?.name ?? detail.connectionId} · {detail.connectionRevision}</dd></div>
        {detail.mode === "direct" ? <div><dt className={muted}>{t("发送方式", "Delivery mode")}</dt>
          <dd>{t("直接发送", "Direct send")}{detail.channel && ` · ${channelLabel(detail.channel, t)}`}</dd></div> :
          <div><dt className={muted}>{t("模板修订与语言", "Template revision and language")}</dt>
            <dd>{template ? `${template.templateKey} · v${template.revision}` : detail.templateRevision} · {detail.locale}</dd></div>}
        {detail.providerMessageId && <div><dt className={muted}>{t("供应商流水号", "Provider reference")}</dt><dd className="break-all">{detail.providerMessageId}</dd></div>}
        {detail.acceptedAtMs !== null && <div><dt className={muted}>{t("已受理时间", "Accepted at")}</dt><dd>{new Date(detail.acceptedAtMs).toLocaleString()}</dd></div>}
      </dl>
      {detail.acceptedAtMs !== null && driver?.statusQuery && <div><Button variant="outline" disabled={busy} onClick={async () => {
        const updated = await run<MessageRecord>(`records/${detail.messageId}/refresh`, "POST", {});
        if (!updated) return;
        onUpdated(updated);
      }}>{t("查询供应商状态", "Check provider status")}</Button></div>}
      {Boolean(detail.events?.length) && <ul className="grid gap-2 border-t pt-3 text-sm">{detail.events?.map(event => <li key={event.id}>
        {deliveryStateLabel(event.state, t)} · {new Date(event.occurredAtMs).toLocaleString()} {event.code && <span className={muted}>· {event.code}</span>}
      </li>)}</ul>}
  </>;
}
