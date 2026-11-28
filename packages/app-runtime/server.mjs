import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { MANIFEST_PATH } from "./protocol.mjs";

const MF_ASSET = /^\/\.well-known\/mosaic-mf\/[a-z][a-z0-9-]{0,49}\/(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\/(?:mf-release\.json|(?:browser|node)\/(?:[\w][\w.-]{0,159}\/){0,6}[\w][\w.-]{0,159}\.(?:json|js|css))$/;
const mime = { js: "text/javascript", css: "text/css", json: "application/json" };

/**
 * Mount on the configured discovery origin. The normal public application
 * router must not expose the private discovery directory.
 */
export function createDiscoveryHandler({ root, deploymentIdentity = process.env.MOSAIC_DEPLOYMENT_IDENTITY }) {
  const base = resolve(root);
  if (deploymentIdentity != null && !/^[a-f0-9]{64}$/.test(deploymentIdentity))
    throw new TypeError("Invalid Mosaic deployment identity");
  return async function discover(pathname, method = "GET") {
    if (pathname !== MANIFEST_PATH && (!MF_ASSET.test(pathname) || pathname.trim() !== pathname)) return null;
    const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (method !== "GET" && method !== "HEAD") return { status: 405, headers: { ...headers, Allow: "GET, HEAD" } };
    try {
      const file = await realpath(resolve(base, pathname.slice(1)));
      if (!file.startsWith(await realpath(base) + sep)) return { status: 404, headers };
      const info = await stat(file);
      if (!info.isFile()) return { status: 404, headers };
      const extension = pathname === MANIFEST_PATH ? "json" : pathname.split(".").at(-1);
      headers["Content-Type"] = mime[extension];
      headers["Content-Length"] = String(info.size);
      if (pathname === MANIFEST_PATH && deploymentIdentity) headers["X-Mosaic-Deployment-Identity"] = deploymentIdentity;
      return { status: 200, headers, ...(method === "GET" ? { body: await readFile(file) } : {}) };
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      return { status: 404, headers };
    }
  };
}
