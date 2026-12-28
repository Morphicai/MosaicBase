'use client';

import type { ComponentProps, ReactNode } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { clearSiteAuthReturn } from '../../lib/auth-return-path';
import { SiteAuthPanel } from './SiteAuthPanel';
import { SiteButton } from './SiteButton';

export function SiteAuthDialog({ open, onOpenChange, trigger, restoreFocus, onSuccess, ...panel }:
  ComponentProps<typeof SiteAuthPanel> & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    trigger?: ReactNode;
    restoreFocus?: () => HTMLElement | null | undefined;
  }) {
  const { copy, initialMode } = panel;
  const title = copy[initialMode === 'register' ? 'auth.register' : 'site.signInTitle'];
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
    <Dialog.Portal>
      <Dialog.Overlay className="site-auth-overlay" />
      <Dialog.Content className="site-auth-dialog" onCloseAutoFocus={event => {
        const target = restoreFocus?.();
        if (target?.isConnected) { event.preventDefault(); target.focus(); }
      }}>
        <Dialog.Title className="sr-only">{title}</Dialog.Title>
        <Dialog.Description className="sr-only">{title}</Dialog.Description>
        <Dialog.Close asChild>
          <SiteButton type="button" variant="ghost" className="site-auth-close" aria-label={copy['site.closeSignIn']}>
            <X aria-hidden />
          </SiteButton>
        </Dialog.Close>
        <SiteAuthPanel {...panel} onSuccess={user => {
          clearSiteAuthReturn();
          onOpenChange(false);
          onSuccess?.(user);
        }} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
