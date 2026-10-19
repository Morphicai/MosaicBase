"use client";
import { X } from "lucide-react";
import * as DialogPrimitive from "radix-ui";
import { cn } from "./utils";
import { useInterfaceText } from "@/components/providers";

export const Dialog = DialogPrimitive.Dialog.Root;
export const DialogTrigger = DialogPrimitive.Dialog.Trigger;
export const DialogClose = DialogPrimitive.Dialog.Close;

export function DialogContent({ className, children, closeDisabled, ...props }: React.ComponentProps<typeof DialogPrimitive.Dialog.Content> & { closeDisabled?: boolean }) {
  const text = useInterfaceText();
  return <DialogPrimitive.Dialog.Portal>
    <DialogPrimitive.Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
    <DialogPrimitive.Dialog.Content className={cn("fixed left-1/2 top-1/2 z-50 grid min-w-0 grid-cols-1 w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-background p-6 shadow-lg", className)} {...props}>
      {children}
      <DialogPrimitive.Dialog.Close disabled={closeDisabled} className="absolute right-4 top-4 rounded-sm opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40" aria-label={text("admin.ui.close")}>
        <X className="size-4" />
      </DialogPrimitive.Dialog.Close>
    </DialogPrimitive.Dialog.Content>
  </DialogPrimitive.Dialog.Portal>;
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("space-y-1.5 text-left", className)} {...props} />;
}
export function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Dialog.Title>) {
  return <DialogPrimitive.Dialog.Title className={cn("text-lg font-semibold", className)} {...props} />;
}
export function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Dialog.Description>) {
  return <DialogPrimitive.Dialog.Description className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />;
}
