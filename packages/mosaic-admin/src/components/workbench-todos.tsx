"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FileText, HardDrive, Languages, RefreshCw, ServerCrash } from "lucide-react";

type Source = { state: "available" | "unavailable"; checkedAt: string; error?: string; [key: string]: unknown };
type Summary = { checkedAt: string; sources: Record<string, Source | undefined> };

export interface TodoLabels {
  title: string;
  drafts: string;
  missing: string;
  storage: string;
  attention: string;
  services: string;
  unavailable: string;
  retry: string;
  none: string;
  reasons: Record<string, string>;
}

/**
 * 工作台真实待办:只渲染响应里出现的来源(无权来源服务端就不返回,
 * 前端也不占位);来源不可用显示重试而不是 0。代次保护:慢响应
 * 返回时若已有更新的请求,直接丢弃,不回退到旧数据。
 */
export function WorkbenchTodos({ labels }: { labels: TodoLabels }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const res = await fetch("/api/workbench/summary", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Summary;
      if (ticket !== generation.current) return;
      setSummary(data);
      setFailed(false);
    } catch {
      if (ticket !== generation.current) return;
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) {
    return (
      <section aria-label={labels.title} className="space-y-4">
        <h3 className="text-lg font-semibold tracking-tight">{labels.title}</h3>
        <Card>
          <CardContent className="flex items-center justify-between gap-4 py-6">
            <p className="text-sm text-muted-foreground">{labels.unavailable}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="size-4" />
              {labels.retry}
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }
  if (!summary) return null;

  const cards: React.ReactNode[] = [];
  const retryButton = (
    <Button variant="outline" size="sm" onClick={() => void load()}>
      <RefreshCw className="size-4" />
      {labels.retry}
    </Button>
  );
  const unavailableCard = (key: string, icon: React.ReactNode, title: string) => (
    <Card key={key}>
      <CardHeader>
        {icon}
        <CardTitle>{title}</CardTitle>
        <CardDescription>{labels.unavailable}</CardDescription>
      </CardHeader>
      <CardContent>{retryButton}</CardContent>
    </Card>
  );

  const content = summary.sources.content;
  if (content) {
    cards.push(
      content.state === "available" ? (
        <TodoCard
          key="content"
          icon={<FileText className="mb-3 size-6 text-muted-foreground" />}
          title={labels.drafts}
          value={Number(content.drafts ?? 0)}
          href="/articles?status=draft"
        />
      ) : (
        unavailableCard("content", <FileText className="mb-3 size-6 text-muted-foreground" />, labels.drafts)
      ),
    );
  }
  const i18n = summary.sources.i18n;
  if (i18n) {
    const byLanguage = (i18n.byLanguage as Array<{ locale: string; missing: number }> | undefined) ?? [];
    cards.push(
      i18n.state === "available" ? (
        <Card key="i18n">
          <CardHeader>
            <Languages className="mb-3 size-6 text-muted-foreground" />
            <CardTitle>{labels.missing}</CardTitle>
            <CardDescription>
              <span className="text-2xl font-semibold text-foreground">{Number(i18n.missing ?? 0)}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {byLanguage.map((entry) => (
              <Button key={entry.locale} variant="outline" size="sm" asChild>
                <Link href={`/i18n?locale=${encodeURIComponent(entry.locale)}`}>
                  {entry.locale}
                  <Badge variant="secondary">{entry.missing}</Badge>
                </Link>
              </Button>
            ))}
          </CardContent>
        </Card>
      ) : (
        unavailableCard("i18n", <Languages className="mb-3 size-6 text-muted-foreground" />, labels.missing)
      ),
    );
  }
  const storage = summary.sources.storage;
  if (storage) {
    const attention = Number(storage.attention ?? 0);
    cards.push(
      storage.state === "available" ? (
        <TodoCard
          key="storage"
          icon={<HardDrive className="mb-3 size-6 text-muted-foreground" />}
          title={labels.storage}
          value={Number(storage.unfinished ?? 0)}
          href="/storage"
          extra={attention > 0 ? <Badge variant="destructive">{`${labels.attention} ${attention}`}</Badge> : undefined}
        />
      ) : (
        unavailableCard("storage", <HardDrive className="mb-3 size-6 text-muted-foreground" />, labels.storage)
      ),
    );
  }
  const service = summary.sources.service;
  if (service) {
    const items = (service.items as Array<{ key: string; reasons: string[] }> | undefined) ?? [];
    cards.push(
      service.state === "available" ? (
        <Card key="service">
          <CardHeader>
            <ServerCrash className="mb-3 size-6 text-muted-foreground" />
            <CardTitle>{labels.services}</CardTitle>
            <CardDescription>
              <Link href="/services" className="text-2xl font-semibold text-foreground hover:underline">
                {Number(service.abnormal ?? 0)}
              </Link>
            </CardDescription>
          </CardHeader>
          {items.length > 0 && (
            <CardContent className="space-y-2">
              {items.map((item) => (
                <div key={item.key} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{item.key}</span>
                  {item.reasons.map((reason) => (
                    <Badge key={reason} variant="secondary">
                      {labels.reasons[reason] ?? reason}
                    </Badge>
                  ))}
                </div>
              ))}
            </CardContent>
          )}
        </Card>
      ) : (
        unavailableCard("service", <ServerCrash className="mb-3 size-6 text-muted-foreground" />, labels.services)
      ),
    );
  }

  if (cards.length === 0) return null;
  const allZero =
    summary.sources.content && summary.sources.i18n && summary.sources.storage && summary.sources.service
      ? Number(summary.sources.content.drafts ?? 0) +
          Number(summary.sources.i18n.missing ?? 0) +
          Number(summary.sources.storage.unfinished ?? 0) +
          Number(summary.sources.service.abnormal ?? 0) ===
        0
      : false;
  return (
    <section aria-label={labels.title} className="space-y-4">
      <h3 className="text-lg font-semibold tracking-tight">{labels.title}</h3>
      {allZero && <p className="text-sm text-muted-foreground">{labels.none}</p>}
      <div className="grid gap-6 md:grid-cols-2">{cards}</div>
    </section>
  );
}

function TodoCard({
  icon,
  title,
  value,
  href,
  extra,
}: {
  icon: React.ReactNode;
  title: string;
  value: number;
  href: string;
  extra?: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        {icon}
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          <Link href={href} className="text-2xl font-semibold text-foreground hover:underline">
            {value}
          </Link>
        </CardDescription>
      </CardHeader>
      {extra && <CardContent>{extra}</CardContent>}
    </Card>
  );
}
