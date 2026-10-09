"use client";
import * as TabsPrimitive from "radix-ui";
import { cn } from "./utils";

export const Tabs = TabsPrimitive.Tabs.Root;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Tabs.List>) {
  return <TabsPrimitive.Tabs.List className={cn("inline-flex h-10 items-center justify-start gap-1 rounded-md bg-muted p-1 text-muted-foreground", className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Tabs.Trigger>) {
  return <TabsPrimitive.Tabs.Trigger className={cn("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm", className)} {...props} />;
}

export function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Tabs.Content>) {
  return <TabsPrimitive.Tabs.Content className={cn("mt-4 focus-visible:outline-none", className)} {...props} />;
}
