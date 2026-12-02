"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckIcon, CopyIcon, KeyRoundIcon, PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SecretBindingOption, SecretBindingView } from "@/lib/secrets-management";

export type SecretFieldT = (zh: string, en: string) => string;

export type SecretFieldProps = {
  /** 资源类型与 ID：绑定归属，Core 按类型核对该资源自身的配置权限。 */
  ownerType: string;
  ownerId: string;
  /** 资源声明的密钥字段名，例如 `apiKeySecret`。 */
  field: string;
  /** 跟随资源的环境；资源配置为 staging 时只能绑定 staging 有值的密钥。 */
  env: string;
  label: string;
  /** 业务范围：只列出这些分组里的共享密钥；省略表示不限制。 */
  groups?: readonly string[];
  required?: boolean;
  disabled?: boolean;
  /** 当前绑定（元数据），由资源页面从绑定清单读取后传入。 */
  binding?: SecretBindingView | null;
  /**
   * immediate（默认）：选择或新增后组件自己调用绑定接口。
   * controlled：组件只上报选择 `{ ref } | { value, group, key } | null`，由资源页面在自己的事务里保存；
   * 适合需要把凭据与资源修订一起提交的模块（如消息中心连接）。
   */
  mode?: "immediate" | "controlled";
  onBound?: (next: SecretBindingView) => void;
  onCleared?: () => void;
  onChange?: (selection: SecretFieldSelection | null) => void;
  t: SecretFieldT;
};

export type SecretFieldSelection = { ref: string } | { value: string; group: string; key: string; label?: string };

type Item = { kind: "existing"; option: SecretBindingOption } | { kind: "create"; value: string };

/** 大小写不敏感地按分组 / 键名过滤可绑定密钥。 */
export function filterSecretOptions(options: readonly SecretBindingOption[], query: string): SecretBindingOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...options];
  return options.filter(option => `${option.groupName}/${option.keyName}`.toLowerCase().includes(needle));
}

/** 列表项：已有密钥 + （有输入且无同名键时的）「新增 <输入>」。 */
export function secretFieldItems(options: readonly SecretBindingOption[], query: string): Item[] {
  const trimmed = query.trim();
  const existing = filterSecretOptions(options, trimmed).map(option => ({ kind: "existing" as const, option }));
  const exact = options.some(option => option.keyName === trimmed);
  return trimmed && !exact ? [...existing, { kind: "create", value: trimmed }] : existing;
}

/** 触发按钮与已绑定项显示的文字：显示名（若有）+ `分组/键名 · 环境 · v版本`。 */
export function secretBindingLabel(binding: SecretBindingView | null | undefined, env: string): string | null {
  if (!binding) return null;
  const version = binding.version === null ? "" : ` · v${binding.version}`;
  return `${binding.label ? `${binding.label} · ` : ""}${binding.ref} · ${env}${version}`;
}

/** 新值默认分组与建议键名：基于字段名，绝不使用资源 ID。 */
export function suggestedSecretKey(field: string): string {
  const normalized = field.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return (/^[A-Z]/.test(normalized) ? normalized : "SECRET").slice(0, 64);
}

export async function bindSecret(input: { ownerType: string; ownerId: string; field: string; env: string; groups?: readonly string[] },
  selection: SecretFieldSelection): Promise<SecretBindingView> {
  const response = await fetch("/api/secrets/bindings", { method: "PUT", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, ...(input.groups?.length ? { groups: [...input.groups] } : {}), ...selection }) });
  const payload = await response.json().catch(() => null) as { data?: SecretBindingView; msg?: string; data__?: unknown } | null;
  if (!response.ok || !payload?.data) throw new Error(payload?.msg || "SECRET_BINDING_FAILED");
  return payload.data;
}

export async function unbindSecret(input: { ownerType: string; ownerId: string; field: string; env: string }): Promise<void> {
  const path = [input.ownerType, input.ownerId, input.field, input.env].map(encodeURIComponent).join("/");
  const response = await fetch(`/api/secrets/bindings/${path}`, { method: "DELETE", cache: "no-store" });
  if (!response.ok) throw new Error("SECRET_UNBIND_FAILED");
}

/**
 * 通用密钥字段：一个可搜索的选择器，选已有密钥或就地新增；显示当前绑定与环境，可更换或清除。
 * 明文只在「新增」时经 BFF 写入 Core，页面从不读取任何密钥值。
 */
export function SecretField({ ownerType, ownerId, field, env, label, groups, required, disabled, binding, mode = "immediate", onBound, onCleared, onChange, t }: SecretFieldProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<SecretBindingOption[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** controlled 模式下尚未提交的选择；null 表示已清除。 */
  const [pending, setPending] = useState<SecretFieldSelection | null | undefined>(undefined);
  const [createDraft, setCreateDraft] = useState<{ value: string; group: string; key: string; label: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const items = useMemo(() => secretFieldItems(options ?? [], query), [options, query]);
  const controlled = mode === "controlled";
  const current = secretBindingLabel(binding, env);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError(null);
    const params = new URLSearchParams({ ownerType, ownerId, field, env });
    for (const group of groups ?? []) params.append("groups", group);
    void (async () => {
      try {
        const response = await fetch(`/api/secrets/bindings/options?${params}`, { signal: controller.signal, cache: "no-store" });
        const payload = await response.json().catch(() => null) as { data?: SecretBindingOption[] } | null;
        if (!response.ok || !Array.isArray(payload?.data)) throw new Error();
        if (!controller.signal.aborted) setOptions(payload!.data!);
      } catch { if (!controller.signal.aborted) setOptions([]); }
    })();
    return () => controller.abort();
  }, [open, ownerType, ownerId, field, env, groups]);

  async function submitSelection(selection: SecretFieldSelection) {
    setError(null);
    if (controlled) {
      setPending(selection);
      // The parent saves the selection in its own transaction (e.g. together with the connection revision).
      onChange?.(selection);
      setOpen(false); setQuery(""); setCreateDraft(null);
      return;
    }
    setBusy(true);
    try {
      const next = await bindSecret({ ownerType, ownerId, field, env, groups }, selection);
      onBound?.(next);
      setOpen(false); setQuery(""); setCreateDraft(null);
    } catch (failure) {
      setError(failure instanceof Error && /^[A-Z_]+$/.test(failure.message) ? failure.message : "SECRET_BINDING_FAILED");
    } finally { setBusy(false); }
  }

  function choose(item: Item) {
    if (item.kind === "create") {
      setCreateDraft({ value: item.value, group: groups?.[0] ?? "messaging", key: suggestedSecretKey(field), label: "" });
      return;
    }
    void submitSelection({ ref: item.option.ref });
  }

  async function copyReference() {
    if (!binding?.ref) return;
    try {
      await navigator.clipboard.writeText(binding.ref);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { setError("SECRET_COPY_FAILED"); }
  }

  async function clear() {
    setError(null);
    if (controlled) { setPending(null); onChange?.(null); onCleared?.(); setOpen(false); return; }
    setBusy(true);
    try { await unbindSecret({ ownerType, ownerId, field, env }); onCleared?.(); setOpen(false); }
    catch { setError("SECRET_UNBIND_FAILED"); }
    finally { setBusy(false); }
  }

  const pendingOption = pending && "ref" in pending ? (options ?? []).find(option => option.ref === pending.ref) : undefined;
  const pendingLabel = controlled && pending ? ("value" in pending ? t("将新增密钥", "New secret") : pendingOption ? `${pendingOption.groupName}/${pendingOption.keyName}` : t("已选密钥", "Selected secret")) : null;
  const showClear = controlled ? binding !== undefined && binding !== null || pending !== undefined : Boolean(binding);

  return <div className="grid min-w-0 gap-1.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={id} className="text-sm font-medium">{label}{required ? <span aria-hidden className="ml-0.5 text-destructive">*</span> : null}</label>
      <div className="flex items-center gap-1">
        {binding?.ref && <Button type="button" variant="ghost" size="sm" disabled={disabled || busy} onClick={copyReference} aria-label={t("复制引用", "Copy reference")}>
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}{copied ? t("已复制", "Copied") : t("复制引用", "Copy reference")}
        </Button>}
        {showClear && <Button type="button" variant="ghost" size="sm" disabled={disabled || busy} onClick={clear} aria-label={t("清除绑定", "Clear binding")}>
          <XIcon className="size-3.5" />{t("清除", "Clear")}
        </Button>}
      </div>
    </div>
    <Popover open={open && !disabled} onOpenChange={next => { setOpen(next); if (!next) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} disabled={disabled || busy}
          className="justify-between font-normal">
          <span className="flex min-w-0 items-center gap-2"><KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{pendingLabel ? `${pendingLabel} · ${t("待保存", "unsaved")}` : current ?? t("选择或输入密钥", "Choose or enter a secret")}</span></span>
          {binding || pendingLabel ? <CheckIcon className="size-4 shrink-0 text-primary" /> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={t("搜索分组或键名，或输入新密钥", "Search group or key, or type a new secret")} />
          <CommandList id={`${id}-list`}>
            {items.length === 0 ? <CommandEmpty>{options === null ? t("正在加载…", "Loading…") : t("没有可绑定的密钥", "No secrets to bind")}</CommandEmpty> : null}
            {items.some(item => item.kind === "existing") ? <CommandGroup heading={t("已有密钥", "Existing secrets")}>
              {items.filter(item => item.kind === "existing").map(({ option }) => <CommandItem key={option.ref} value={option.ref}
                onSelect={() => choose({ kind: "existing", option })} disabled={busy}>
                <span className="min-w-0 flex-1 truncate">{option.groupName}/{option.keyName}</span>
                <span className="text-xs text-muted-foreground">{env} · v{option.version}</span>
                {binding?.ref === option.ref ? <CheckIcon className="size-4" /> : null}
              </CommandItem>)}
            </CommandGroup> : null}
            {items.some(item => item.kind === "create") ? <CommandGroup heading={t("新增", "Create")}>
              {items.filter(item => item.kind === "create").map(item => <CommandItem key={item.value} value={`create:${item.value}`} onSelect={() => choose(item)} disabled={busy}>
                <PlusIcon className="size-4" /><span className="min-w-0 flex-1 truncate">{t("新增并绑定", "Create and bind")}: <code>{item.value}</code></span>
              </CommandItem>)}
            </CommandGroup> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    {createDraft && <Dialog open onOpenChange={next => { if (!next && !busy) setCreateDraft(null); }}>
      <DialogContent closeDisabled={busy}>
        <DialogHeader>
          <DialogTitle>{t("新增并命名密钥", "Create and name a secret")}</DialogTitle>
          <DialogDescription>{t("密钥必须有人工命名的分组和键名，便于跨环境识别和复制引用。", "Name the group and key so the reference is readable across environments.")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5"><Label htmlFor={`${id}-new-value`}>{t("密钥值", "Secret value")}</Label>
            <Input id={`${id}-new-value`} type="password" autoComplete="new-password" maxLength={8192} required
              value={createDraft.value} onChange={event => setCreateDraft({ ...createDraft, value: event.target.value })} /></div>
          <div className="grid gap-1.5"><Label htmlFor={`${id}-new-group`}>{t("分组", "Group")}</Label>
            <Input id={`${id}-new-group`} value={createDraft.group} maxLength={63} required
              onChange={event => setCreateDraft({ ...createDraft, group: event.target.value })} /></div>
          <div className="grid gap-1.5"><Label htmlFor={`${id}-new-key`}>{t("键名", "Key name")}</Label>
            <Input id={`${id}-new-key`} value={createDraft.key} maxLength={64} required
              onChange={event => setCreateDraft({ ...createDraft, key: event.target.value })} /></div>
          <div className="grid gap-1.5"><Label htmlFor={`${id}-new-label`}>{t("显示名（可选）", "Display name (optional)")}</Label>
            <Input id={`${id}-new-label`} value={createDraft.label} maxLength={128}
              onChange={event => setCreateDraft({ ...createDraft, label: event.target.value })} /></div>
          <p className="text-xs text-muted-foreground">{t("引用", "Reference")}: <code>{createDraft.group}/{createDraft.key}</code></p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setCreateDraft(null)}>{t("取消", "Cancel")}</Button>
          <Button type="button" disabled={busy || !createDraft.value || !createDraft.group || !createDraft.key}
            onClick={() => void submitSelection({ value: createDraft.value, group: createDraft.group, key: createDraft.key, ...(createDraft.label.trim() ? { label: createDraft.label.trim() } : {}) })}>
            {t("保存并绑定", "Save and bind")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
