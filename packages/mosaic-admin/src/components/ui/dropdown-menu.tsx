"use client";
import * as DropdownMenuPrimitive from "radix-ui";
import { cn } from "./utils";

export const DropdownMenu = DropdownMenuPrimitive.DropdownMenu.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.DropdownMenu.Trigger;
export const DropdownMenuGroup = DropdownMenuPrimitive.DropdownMenu.Group;

export function DropdownMenuContent({ className, sideOffset = 6, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.DropdownMenu.Content>) {
  return <DropdownMenuPrimitive.DropdownMenu.Portal>
    <DropdownMenuPrimitive.DropdownMenu.Content sideOffset={sideOffset} className={cn("z-50 min-w-44 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md", className)} {...props} />
  </DropdownMenuPrimitive.DropdownMenu.Portal>;
}

export function DropdownMenuItem({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.DropdownMenu.Item>) {
  return <DropdownMenuPrimitive.DropdownMenu.Item className={cn("relative flex cursor-default select-none items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none transition-colors focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50", className)} {...props} />;
}

export function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.DropdownMenu.Label>) {
  return <DropdownMenuPrimitive.DropdownMenu.Label className={cn("px-2.5 py-2 text-xs text-muted-foreground", className)} {...props} />;
}

export function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.DropdownMenu.Separator>) {
  return <DropdownMenuPrimitive.DropdownMenu.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}
