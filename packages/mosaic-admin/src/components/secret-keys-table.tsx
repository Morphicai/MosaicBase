"use client";

import { useId, useState } from "react";
import { ChevronRight, Globe2, KeyRound, Lock, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SecretEnvironmentItem, SecretItem } from "@/lib/secrets-management";
import type en from "@/lib/messages/en-US.json";

export type SecretsUi = typeof en.secretsUi;
export type ValueTarget = { secret: SecretItem; environment: SecretEnvironmentItem; rotate: boolean };

export function environmentLabel(environment: SecretEnvironmentItem, t: SecretsUi) {
  return environment.label || (environment.name === "default" ? t.defaultEnvironment : environment.name);
}

type KeyActions = {
  environments: SecretEnvironmentItem[];
  canWrite: boolean;
  canRotate: boolean;
  locked: boolean;
  t: SecretsUi;
  onEdit: (target: ValueTarget) => void;
  onDelete: (secret: SecretItem) => void;
  onPromote?: (secret: SecretItem) => void;
  onEditMetadata?: (secret: SecretItem) => void;
};

export function SecretKeysTable({ secrets, ...props }: KeyActions & { secrets: SecretItem[] }) {
  const { t, canWrite } = props;
  return (
    <div className="rounded-md border">
      <Table scrollLabel={t.keys}>
        <TableHeader><TableRow>
          <TableHead className="px-3">{t.keyName}</TableHead>
          <TableHead className="px-3">{t.environments}</TableHead>
          <TableHead className="px-3">{t.usages}</TableHead>
          {canWrite && <TableHead className="w-0 px-3"><span className="sr-only">{t.actions}</span></TableHead>}
        </TableRow></TableHeader>
        <TableBody>{secrets.map(secret => <SecretKeyRow key={secret.ref} secret={secret} {...props} />)}</TableBody>
      </Table>
    </div>
  );
}

/** 使用方列表：`ownerType:ownerId / field (env)`，只露资源标识，不含值。 */
export function secretUsageLabel(usage: SecretItem["usages"][number]) {
  // 使用方展示资源类型与可读名称，不暴露内部 ID。
  return `${usage.ownerType}${usage.ownerName ? `:${usage.ownerName}` : ""} / ${usage.field} (${usage.env})`;
}

function SecretKeyRow({ secret, environments, t, canWrite, canRotate, locked, onEdit, onDelete, onPromote, onEditMetadata }: KeyActions & { secret: SecretItem }) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const configured = new Map(secret.envs.map(version => [version.env, version.version]));
  // An internal deployment may have written a new environment since the catalog was read.
  const available = [...environments, ...secret.envs.filter(row => !environments.some(env => env.name === row.env))
    .map(row => ({ name: row.env, label: null, inUse: true }))];
  return (
    <>
      <TableRow>
        <TableCell className="whitespace-normal">
          <Button type="button" variant="ghost" className="h-auto min-w-0 justify-start gap-2 whitespace-normal px-1 py-1 text-left" onClick={() => setOpen(!open)}
            aria-expanded={open} aria-controls={open ? regionId : undefined} aria-label={secret.keyName}>
            <ChevronRight aria-hidden="true" className={open ? "rotate-90 text-muted-foreground" : "text-muted-foreground"} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <code className="text-xs font-semibold">{secret.label ?? secret.keyName}</code>
              {secret.label && <code className="ml-2 text-xs font-normal text-muted-foreground">{secret.groupName}/{secret.keyName}</code>}
              {secret.owner && <span className="mt-0.5 flex items-center gap-1 text-xs font-normal text-muted-foreground" title={`${t.ownedBy}: ${secret.owner.type}:${secret.owner.id}`}>
                <Lock aria-hidden="true" className="size-3" />{t.ownedBy} · {secret.owner.type}:{secret.owner.id}
              </span>}
              {secret.note && <span className="block text-xs font-normal text-muted-foreground">{secret.note}</span>}
            </span>
          </Button>
        </TableCell>
        <TableCell className="whitespace-normal px-3 text-xs text-muted-foreground">
          {t.configuredCount.replace("{count}", String(configured.size)).replace("{total}", String(available.length))}
        </TableCell>
        <TableCell className="whitespace-normal px-3 text-xs">
          {secret.usages.length === 0 ? <span className="text-muted-foreground">{t.noUsages}</span> :
            <ul className="grid gap-0.5 [overflow-wrap:anywhere]">{secret.usages.map(usage =>
              <li key={`${usage.ownerType}:${usage.ownerId}:${usage.field}:${usage.env}`}>{secretUsageLabel(usage)}</li>)}</ul>}
        </TableCell>
        {canWrite && <TableCell className="text-right">
          {onEditMetadata && <Button type="button" variant="ghost" size="icon-sm" disabled={locked}
            aria-label={`${t.editMetadata}: ${secret.keyName}`} onClick={() => onEditMetadata(secret)}>
            <Pencil aria-hidden="true" className="size-3.5" />
          </Button>}
          {secret.owner && onPromote && <Button type="button" variant="ghost" size="icon-sm" disabled={locked}
            aria-label={`${t.promoteShared}: ${secret.keyName}`} title={t.ownedByHint} onClick={() => onPromote(secret)}>
            <Globe2 aria-hidden="true" className="size-3.5" />
          </Button>}
          <Button type="button" variant="ghost" size="icon-sm" disabled={locked} aria-label={`${t.deleteSecret}: ${secret.keyName}`} onClick={() => onDelete(secret)}>
            <Trash2 aria-hidden="true" className="size-3.5" />
          </Button>
        </TableCell>}
      </TableRow>
      {open && <TableRow className="bg-muted/25 hover:bg-muted/25">
        <TableCell id={regionId} colSpan={canWrite ? 4 : 3} className="p-3 whitespace-normal sm:pl-9">
          <ul className="divide-y rounded-md border bg-background">
            {available.map(environment => {
              const label = environmentLabel(environment, t);
              const version = configured.get(environment.name);
              const rotate = version !== undefined && canRotate;
              const action = version === undefined ? t.setValue : t.editValue;
              return (
                <li key={environment.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="text-sm font-medium">{label}</span>
                    {label !== environment.name && <code className="ml-2 text-xs text-muted-foreground">{environment.name}</code>}
                  </div>
                  {version === undefined ? <span className="text-xs text-muted-foreground">{t.noValue}</span> :
                    <Badge variant="secondary">v{version}</Badge>}
                  {(canWrite || rotate) && <Button type="button" variant="outline" size="sm" disabled={locked}
                    aria-label={`${action}: ${label}`} onClick={() => onEdit({ secret, environment, rotate })}>{action}</Button>}
                </li>
              );
            })}
          </ul>
        </TableCell>
      </TableRow>}
    </>
  );
}
