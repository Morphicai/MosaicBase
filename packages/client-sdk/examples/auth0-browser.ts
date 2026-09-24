import { createOptimusClient } from "../src";

/** Host-owned browser handler for an administrator-bound Auth0/OIDC Connection. */
export async function beginAuth0Login(): Promise<void> {
  const client = createOptimusClient({ apiBaseUrl: "/api", realmKey: "shop-web", appId: "shop-web" });
  const result = await client.auth.begin("auth0-web");
  if (result.kind !== "redirect" || !result.authorizationUrl) throw new Error("Auth0 login is unavailable");
  window.location.assign(result.authorizationUrl);
}

/** Invoke after the fixed, administrator-configured callback returns to this host. */
export async function restoreAuth0PortalSession() {
  const client = createOptimusClient({ apiBaseUrl: "/api", realmKey: "shop-web", appId: "shop-web" });
  return client.auth.me();
}
