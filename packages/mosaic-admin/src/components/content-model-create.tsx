"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { ContentFeedback } from "@/components/content-feedback";
import { ContentModelDefinitionEditor } from "@/components/content-model-definition-editor";
import { contentRequest, type ContentFailure } from "@/components/content-request";
import { useInterfaceText } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { readModelDraft } from "@/lib/content-model-draft";
import { contentModelPath, contentScopeName, contentScopePath, type ContentModelView, type ContentScopeView } from "@/lib/content-models-contract";
import type { SiteLanguages } from "@/lib/contracts";

export function ContentModelCreate({ scopes, languages }: { scopes: ContentScopeView[]; languages: SiteLanguages }) {
  const text = useInterfaceText();
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [definition, setDefinition] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ContentFailure | null>(null);
  const options = scopes.filter(entry => entry.canDefine);
  if (!options.length) return null;
  const selected = options.find(entry => contentScopePath(entry.scope) === target) ?? options[0];

  function toggle(next: boolean) {
    if (busy) return;
    if (next) {
      setTarget(contentScopePath(options[0].scope));
      setFailure(null);
      setDefinition(JSON.stringify({
        kind: "singleton",
        modelKey: "",
        label: {},
        fields: [{ key: "", type: "text", label: {} }],
      }, null, 2));
    }
    setOpen(next);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = readModelDraft(definition);
    if (!input) {
      setFailure({ code: "CONTENT_DEFINITION_INVALID", fields: {}, reason: text("admin.content.models.invalidjson") });
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const model = await contentRequest<ContentModelView>(`${contentScopePath(selected.scope)}/models`, "POST", input);
      setOpen(false);
      router.push(contentModelPath(selected.scope, model.modelKey));
    } catch (error) {
      setFailure(error as ContentFailure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger asChild><Button><Plus />{text("admin.content.models.new")}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[min(94vw,54rem)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden" closeDisabled={busy}>
        <DialogHeader>
          <DialogTitle>{text("admin.content.models.new")}</DialogTitle>
          <DialogDescription>{text("admin.content.models.newhint")}</DialogDescription>
        </DialogHeader>
        <form className="flex min-h-0 flex-col" onSubmit={create}>
          <div className="min-h-0 space-y-4 overflow-y-auto px-1 pb-4">
            <div className="max-w-56 space-y-2">
              <Label htmlFor={`${uid}-scope`}>{text("admin.content.models.scope")}</Label>
              <Select value={contentScopePath(selected.scope)} onValueChange={setTarget} disabled={busy}>
                <SelectTrigger id={`${uid}-scope`} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {options.map(entry => <SelectItem key={contentScopePath(entry.scope)} value={contentScopePath(entry.scope)}>
                    {contentScopeName(entry.scope, scopes, text("admin.content.scope.site"))}
                  </SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <ContentModelDefinitionEditor source={definition} onChange={setDefinition} languages={languages}
              jsonLabel={text("admin.content.models.json")} busy={busy} />
          </div>
          <div className="shrink-0 space-y-3 border-t pt-4">
            <ContentFeedback notice={null} failure={failure} />
            <DialogFooter>
              <DialogClose asChild><Button type="button" variant="outline" disabled={busy}>{text("admin.ui.cancel")}</Button></DialogClose>
              <Button type="submit" disabled={busy}>{text("admin.content.models.create")}</Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
