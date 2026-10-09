"use client";
import { ThemeProvider } from "next-themes";
export function Providers({ children }: { children: React.ReactNode }) {
  return <ThemeProvider attribute="class" defaultTheme="light" storageKey="mosaic-admin-theme" enableSystem>{children}</ThemeProvider>;
}
