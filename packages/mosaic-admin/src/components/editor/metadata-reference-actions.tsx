"use client";

import { RefreshCw, X } from "lucide-react";
import { useInterfaceText } from "@/components/providers";
import { Button } from "@/components/ui/button";

export function MetadataIconButton({ label, children, ...props }: Omit<React.ComponentProps<typeof Button>, "size"> & { label: string }) {
  return <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} {...props}>{children}</Button>;
}

export function MetadataReferenceActions({ onReplace, onRemove }: { onReplace: () => void; onRemove: () => void }) {
  const t = useInterfaceText();
  return <span className="metadata-reference-actions">
    <MetadataIconButton label={t("admin.content.reference.replace")} onClick={onReplace}><RefreshCw /></MetadataIconButton>
    <MetadataIconButton label={t("admin.content.reference.remove")} onClick={onRemove}><X /></MetadataIconButton>
  </span>;
}
