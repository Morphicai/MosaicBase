"use client";
import { ThemeProvider, useTheme } from "next-themes";
import { createContext, useContext, useEffect, useMemo } from "react";
import { ADMIN_THEME_KEY } from "@/lib/admin-theme";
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
function EnrollmentThemePreference() {
  const { theme } = useTheme();
  useEffect(() => {
    if (theme !== "light" && theme !== "dark" && theme !== "system") return;
    // Make the preference available to the script-free enrollment response.
    document.cookie = `${ADMIN_THEME_KEY}=${theme}; Path=/; SameSite=Lax; Max-Age=31536000${location.protocol === "https:" ? "; Secure" : ""}`;
  }, [theme]);
  return null;
}
export function Providers({ children, t, locale }: { children: React.ReactNode; t: Dictionary; locale: string }) {
  return <InterfaceContext.Provider value={{ t, locale }}><ThemeProvider attribute="class" defaultTheme="light" storageKey={ADMIN_THEME_KEY} enableSystem><EnrollmentThemePreference />{children}</ThemeProvider></InterfaceContext.Provider>;
}
