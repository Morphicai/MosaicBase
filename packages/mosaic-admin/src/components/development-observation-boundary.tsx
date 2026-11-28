"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/** Harness 4.5 captures request bodies and has no per-route redaction option in HarnessScript. */
const sensitive = (path: string) => /^\/(?:storage|auth-providers|users|personal|login|setup|recover|repositories|deploy-targets|deployments)(?:\/|$)/.test(path);
export function DevelopmentObservationBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname(), previous = useRef(pathname);
  const excluded = sensitive(pathname);
  useLayoutEffect(() => {
    if (excluded && previous.current !== pathname) {
      // An existing SPA runtime keeps its API patches after unmount/stop. A fresh document is required.
      // Block interaction during navigation so an asynchronous runtime import cannot observe a form edit.
      document.documentElement.inert = true;
    }
  }, [pathname, excluded]);
  useEffect(() => {
    // Wait for the previous page's passive cleanups (including beforeunload guards).
    if (excluded && previous.current !== pathname) window.location.replace(window.location.href);
    previous.current = pathname;
  }, [pathname, excluded]);
  return excluded ? null : children;
}
