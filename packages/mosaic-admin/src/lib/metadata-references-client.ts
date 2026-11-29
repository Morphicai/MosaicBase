"use client";

import { useEffect, useState } from "react";
import type { ContentReferenceField, MetadataReference } from "@mosaic-base/site-contract";
import type { ReferenceTarget } from "./content-references";

export type MetadataCandidate = { type: ContentReferenceField["type"]; language?: string; value: unknown };
export type MetadataCandidateGroup = {
  scope: MetadataReference["scope"];
  key: string;
  title: string;
  fields: Record<string, MetadataCandidate>;
};

type PreviewEntry = Pick<ReferenceTarget, "path" | "field"> & { value: unknown; key?: string };
type PreviewContext = Pick<ReferenceTarget, "locale" | "appKey" | "modelKey" | "translations">;
type Preview = { data: Record<string, unknown>; fieldLocales: Record<string, string>; issues: Record<string, string> };

async function request<T>(path: string, signal: AbortSignal, body?: string): Promise<T> {
  const response = await fetch("/api/" + path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    cache: "no-store",
    ...(body !== undefined && { method: "POST", headers: { "Content-Type": "application/json" }, body }),
  });
  if (!response.ok) throw new Error("Metadata request failed");
  return response.json() as Promise<T>;
}

export function useMetadataCandidates({ path, appKey, modelKey, locale }: ReferenceTarget, fixedLanguage?: string) {
  const query = new URLSearchParams({ path, ...(appKey && { appKey }), ...(modelKey && { modelKey }),
    ...(fixedLanguage ? { locale: fixedLanguage, exact: "true" } : locale ? { locale } : {}),
  }).toString();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ query: string; attempt: number; groups?: MetadataCandidateGroup[] }>();
  useEffect(() => {
    const abort = new AbortController();
    request<MetadataCandidateGroup[]>(`content/metadata/references/candidates?${query}`, abort.signal).then(groups => {
      if (!abort.signal.aborted) setResult({ query, attempt, groups });
    }, () => {
      if (!abort.signal.aborted) setResult({ query, attempt });
    });
    return () => abort.abort();
  }, [query, attempt]);
  const current = result?.query === query && result.attempt === attempt ? result : undefined;
  return { groups: current?.groups, failed: !!current && !current.groups, retry: () => setAttempt(value => value + 1) };
}

export function useMetadataProjection({ locale, appKey, modelKey, translations }: PreviewContext, entries: PreviewEntry[]) {
  const values = entries.filter(entry => entry.value !== undefined);
  const payload = values.length ? JSON.stringify({ locale, appKey, modelKey, entries: values }) : undefined;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ payload: string; attempt: number; preview?: Preview }>();
  useEffect(() => {
    if (!payload) return;
    const abort = new AbortController();
    const timeout = setTimeout(() => {
      request<Preview>(translations ? "i18n/text/preview" : "content/metadata/references/preview", abort.signal, payload).then(preview => {
        if (!abort.signal.aborted) setResult({ payload, attempt, preview });
      }, () => {
        if (!abort.signal.aborted) setResult({ payload, attempt });
      });
    }, 150);
    return () => { clearTimeout(timeout); abort.abort(); };
  }, [payload, attempt, translations]);
  const current = payload !== undefined && result?.payload === payload && result.attempt === attempt ? result : undefined;
  return {
    pending: !!payload && !current,
    failed: !!current && !current.preview,
    data: current?.preview?.data,
    issues: current?.preview?.issues,
    fieldLocales: current?.preview?.fieldLocales,
    retry: () => setAttempt(previous => previous + 1),
  };
}

export function useMetadataPreview(target: ReferenceTarget, value: unknown) {
  const { path, field } = target;
  const projection = useMetadataProjection(target, [{ path, field, value }]);
  return {
    pending: projection.pending,
    failed: projection.failed || !!projection.issues?.[path],
    value: projection.data && Object.hasOwn(projection.data, path) ? projection.data[path] : undefined,
    language: projection.fieldLocales && Object.hasOwn(projection.fieldLocales, path) ? projection.fieldLocales[path] : undefined,
    retry: projection.retry,
  };
}
