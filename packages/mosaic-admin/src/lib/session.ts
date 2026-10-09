import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentAdmin, CoreError, SESSION_COOKIE, setupStatus } from "./core";
import type { AdminSelf } from "./contracts";
export async function sessionToken() { return (await cookies()).get(SESSION_COOKIE)?.value; }
export async function entryState(): Promise<{ state: "setup" | "login" | "ready" | "unavailable"; user?: AdminSelf }> {
  try {
    if (!(await setupStatus()).isInitialized) return { state: "setup" };
    const token = await sessionToken();
    if (!token) return { state: "login" };
    try { return { state: "ready", user: await currentAdmin(token) }; }
    catch (error) { if (error instanceof CoreError && error.kind === "unauthenticated") return { state: "login" }; throw error; }
  } catch { return { state: "unavailable" }; }
}
export async function requireAdmin() {
  const entry = await entryState();
  if (entry.state === "setup") redirect("/setup");
  if (entry.state === "login") redirect("/login");
  return entry;
}
