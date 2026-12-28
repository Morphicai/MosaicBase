import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { SiteButton as Button } from "../../../site-kit/src/components/layout/SiteButton";
import { CheckoutPanel } from "./CheckoutPanel";

/**
 * Optional default checkout dialog built solely on CheckoutPanel and the public CheckoutFlow.
 * Closing or pressing Escape exits the presentation, disposes listeners/adapters via onClose,
 * restores focus to the trigger, and never cancels the underlying payment.
 */
export function CheckoutDialog({
  open,
  externalOverlayOpen = false,
  title,
  description,
  onClose,
  t,
  panelProps,
  preface,
}) {
  return (
    <Dialog.Root open={open && !externalOverlayOpen} onOpenChange={next => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="shop-overlay" />
        <Dialog.Content
          className="shop-dialog shop-purchase-dialog"
          onCloseAutoFocus={event => event.preventDefault()}
        >
          <div className="shop-dialog-heading">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button
                type="button"
                variant="ghost"
                className="shop-icon-button"
                aria-label={t("Close", "关闭")}
              >
                <X size={18} />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">{description}</Dialog.Description>
          {preface}
          <CheckoutPanel
            {...panelProps}
            t={t}
            headerSlot={null}
            className="shop-panel checkout-panel"
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
