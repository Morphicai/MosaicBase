"use client";
import { ThemeProvider } from "next-themes";
import { createContext, useContext, useMemo } from "react";
import type { Dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
const InterfaceContext = createContext<{ t: Dictionary; locale: string } | null>(null);
export function useInterfaceText() {
  const context = useContext(InterfaceContext);
  if (!context) throw new Error("Administration interface provider is missing");
  return useMemo(() => interfaceText(context.t), [context.t]);
}
export function useInterfaceLocale() {
  const context = useContext(InterfaceContext);
  if (!context) throw new Error("Administration interface provider is missing");
  return context.locale;
}
export function Providers({ children, t, locale }: { children: React.ReactNode; t: Dictionary; locale: string }) {
  return <InterfaceContext.Provider value={{ t, locale }}><ThemeProvider attribute="class" defaultTheme="light" storageKey="mosaic-admin-theme" enableSystem>{children}</ThemeProvider></InterfaceContext.Provider>;
}
