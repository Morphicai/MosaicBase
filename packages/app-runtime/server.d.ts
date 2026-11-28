export interface DiscoveryResponse {
  status: number;
  headers: Record<string, string>;
  body?: Uint8Array;
}
export function createDiscoveryHandler(options: { root: string; deploymentIdentity?: string }):
  (pathname: string, method?: string) => Promise<DiscoveryResponse | null>;
