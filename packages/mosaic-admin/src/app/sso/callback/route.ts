import { adminSsoCallback } from "@/lib/sso";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return adminSsoCallback(request);
}
