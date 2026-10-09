"use client";
import { ChevronDown } from "lucide-react";
import * as SelectPrimitive from "radix-ui";
import { cn } from "./utils";

export const Select = SelectPrimitive.Select.Root;
export const SelectGroup = SelectPrimitive.Select.Group;
export const SelectValue = SelectPrimitive.Select.Value;

export function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Select.Trigger>) {
  return <SelectPrimitive.Select.Trigger className={cn("flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-3 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50", className)} {...props}>
    {children}<SelectPrimitive.Select.Icon asChild><ChevronDown className="size-4 opacity-60" /></SelectPrimitive.Select.Icon>
  </SelectPrimitive.Select.Trigger>;
}

export function SelectContent({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Select.Content>) {
  return <SelectPrimitive.Select.Portal>
    <SelectPrimitive.Select.Content className={cn("z-50 min-w-32 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md", className)} {...props}>
      <SelectPrimitive.Select.Viewport className="p-1">{children}</SelectPrimitive.Select.Viewport>
    </SelectPrimitive.Select.Content>
  </SelectPrimitive.Select.Portal>;
}

export function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Select.Item>) {
  return <SelectPrimitive.Select.Item className={cn("relative flex cursor-default select-none items-center rounded-sm px-2.5 py-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50", className)} {...props}>
    <SelectPrimitive.Select.ItemText>{children}</SelectPrimitive.Select.ItemText>
  </SelectPrimitive.Select.Item>;
}
