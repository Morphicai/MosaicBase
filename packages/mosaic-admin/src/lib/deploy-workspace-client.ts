export class DeployRequestFailure extends Error {
  constructor(public readonly code: string, public readonly body?: Record<string, unknown>) { super(code); }
}

export async function deployRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/deploy/" + path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(130000),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch { throw new DeployRequestFailure("NETWORK_UNAVAILABLE"); }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const raw = value?.failureCode || value?.message || "";
    const code = typeof raw === "string" && /^[A-Z][A-Z0-9_]{2,100}(:[A-Za-z0-9_.:-]{1,64})?$/.test(raw)
      ? raw : response.status === 403 ? "FORBIDDEN" : "FAILED";
    throw new DeployRequestFailure(code, value && typeof value === "object" ? value : undefined);
  }
  return value as T;
}
