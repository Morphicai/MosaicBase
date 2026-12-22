"use client";

import { useInterfaceText } from "@/components/providers";
import { DialogContent as DialogContentView } from "./dialog-view";

export { Dialog, DialogTrigger, DialogClose, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./dialog-view";

export function DialogContent(props: Omit<React.ComponentProps<typeof DialogContentView>, "closeLabel">) {
  const t = useInterfaceText();
  return <DialogContentView {...props} closeLabel={t("admin.ui.close")} />;
}
