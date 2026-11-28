"use client";

import { useId, useRef, useState } from "react";
import { Check, Type } from "lucide-react";
import { Popover, ToggleGroup } from "radix-ui";
import { useInterfaceText } from "@/components/providers";
import { EntityIcon, entityIcons, resolveIconName } from "./entity-icon";
import { Button } from "./button";
import { Label } from "./label";

const AUTO = "__auto";
const tile = "group relative h-9 w-full border border-transparent text-muted-foreground hover:text-foreground data-[state=on]:border-primary/50 data-[state=on]:bg-primary/10 data-[state=on]:text-primary";

function SelectedMark() {
  return (
    <Check aria-hidden="true" className="absolute right-0.5 top-0.5 hidden size-2.5 group-data-[state=on]:block" />
  );
}

export function IconPicker({ value, onChange, name, fallbackText, label, disabled, defaultIcon }: {
  value?: string | null;
  onChange: (value: string | null) => void;
  name?: string | null;
  fallbackText?: string;
  label?: string;
  disabled?: boolean;
  defaultIcon?: string;
}) {
  const id = useId();
  const text = useInterfaceText();
  const fieldLabel = label ?? text("admin.icons.label");
  const icon = resolveIconName(value);
  const [open, setOpen] = useState(false);
  const palette = useRef<HTMLDivElement>(null);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Label htmlFor={id}>{fieldLabel}</Label>
      <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <Button id={id} type="button" variant="outline" size="icon" disabled={disabled}>
            <EntityIcon name={name} icon={value ?? defaultIcon} fallbackText={fallbackText} size="xs" />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            ref={palette}
            aria-label={fieldLabel}
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="z-[60] max-h-[var(--radix-popover-content-available-height)] w-[22rem] max-w-[var(--radix-popover-content-available-width)] overflow-y-auto overscroll-contain rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg"
            onOpenAutoFocus={event => {
              const selected = palette.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
              if (selected) {
                event.preventDefault();
                selected.focus();
              }
            }}
          >
            <ToggleGroup.Root
              type="single"
              role="radiogroup"
              aria-label={fieldLabel}
              value={icon ?? (value?.trim() ? "" : AUTO)}
              onValueChange={next => {
                // A second click on the current choice closes the palette without clearing it.
                if (next) onChange(next === AUTO ? null : next);
                setOpen(false);
              }}
              className="grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1"
            >
              <ToggleGroup.Item value={AUTO} aria-label={text("admin.icons.auto")} asChild>
                <Button type="button" variant="ghost" size="icon" className={tile}>
                  <Type aria-hidden="true" className="size-[18px]" />
                  <SelectedMark />
                </Button>
              </ToggleGroup.Item>
              {Object.entries(entityIcons).map(([key, { Icon, label: optionLabel }]) => (
                <ToggleGroup.Item key={key} value={key} aria-label={text(optionLabel)} asChild>
                  <Button type="button" variant="ghost" size="icon" className={tile}>
                    <Icon aria-hidden="true" className="size-[18px]" />
                    <SelectedMark />
                  </Button>
                </ToggleGroup.Item>
              ))}
            </ToggleGroup.Root>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
