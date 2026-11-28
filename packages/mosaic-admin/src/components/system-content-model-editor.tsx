"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ContentModelDefinitionEditor } from "@/components/content-model-definition-editor";
import { ContentFeedback, contentNotice, type ContentNotice } from "@/components/content-feedback";
import { contentRequest, type ContentFailure } from "@/components/content-request";
import { Button } from "@/components/ui/button";
import { useInterfaceText } from "@/components/providers";
import type { SystemContentModel } from "@/lib/content-models-contract";
import type { SiteLanguages } from "@/lib/contracts";
import { readModelDraft } from "@/lib/content-model-draft";

const serialize = (model: SystemContentModel) => JSON.stringify({
  fields: model.candidate ?? model.fields,
  icon: model.candidate ? model.candidateIcon : model.icon === model.defaultIcon ? null : model.icon,
}, null, 2);

export function SystemContentModelEditor({ initial, languages, canDefine, canActivate }: {
  initial: SystemContentModel; languages: SiteLanguages; canDefine: boolean; canActivate: boolean;
}) {
  const t = useInterfaceText();
  const router = useRouter();
  const [model, setModel] = useState(initial);
  const [source, setSource] = useState(() => serialize(initial));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ContentFailure | null>(null);
  const [notice, setNotice] = useState<ContentNotice>(null);
  const dirty = source !== serialize(model);

  async function commit(operation: "candidate" | "activate") {
    const draft = operation === "candidate" ? readModelDraft(source) : {};
    if (!draft) {
      setFailure({ code: "CONTENT_DEFINITION_INVALID", fields: {}, reason: t("admin.content.models.invalidjson") });
      return;
    }
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      const updated = await contentRequest<SystemContentModel>(`system/models/${model.key}/${operation}`,
        operation === "candidate" ? "PUT" : "POST", { ...draft, expectedCandidateRevision: model.candidateRevision });
      setModel(updated);
      setSource(serialize(updated));
      setNotice(operation === "candidate" ? contentNotice("admin.content.definition.saved")
        : contentNotice("admin.content.definition.activated", { revision: updated.definitionRevision }));
      if (operation === "activate") router.refresh();
    } catch (error) {
      setFailure(error as ContentFailure);
    } finally { setBusy(false); }
  }

  return <section className="space-y-4 rounded-lg border bg-card p-5">
    <h2 className="font-semibold">{t("admin.content.system.extensions")}</h2>
    <p className="text-sm text-muted-foreground">{t("admin.content.definition.revision")} {model.definitionRevision}</p>
    <ContentModelDefinitionEditor source={source} onChange={setSource} languages={languages}
      jsonLabel={t("admin.content.definition.candidatelabel")} readOnly={!canDefine} busy={busy}
      systemFields={{ allowPublic: model.allowPublic, defaultIcon: model.defaultIcon }} />
    <div className="flex flex-wrap gap-2">
      {canDefine && <Button type="button" disabled={busy || !dirty} onClick={() => void commit("candidate")}>{t("admin.content.definition.save")}</Button>}
      {canActivate && <Button type="button" variant="outline" disabled={busy || dirty || model.candidate === null} onClick={() => void commit("activate")}>{t("admin.content.definition.activate")}</Button>}
    </div>
    <ContentFeedback notice={notice} failure={failure} reload={() => router.refresh()} />
  </section>;
}
