import 'server-only';
import { ContentEntriesSDK, createMosaicClient, type HttpRequestOptions } from '@mosaic-base/client-sdk';
import { homeCopyPreviewApi } from './home-copy-preview';

/** The isolated SQLite Core has no MF registry, so `withPublicSdk('content.entries')` has no
 * host to read from. The managed-content pilot pages read public entries through the same public
 * SDK directly, and only in the explicit loopback preview; outside it they do not exist.
 * `ContentEntriesSDK` takes the reader interface alone, so server rendering and a browser read
 * send the same request and parse the same projection. */
export function managedContentPreview(): ContentEntriesSDK | undefined {
  const api = homeCopyPreviewApi();
  if (!api) return undefined;
  const { http } = createMosaicClient({ apiBaseUrl: api, timeout: 4000 });
  return new ContentEntriesSDK({
    async get<T>(path: string, options?: HttpRequestOptions): Promise<T> {
      try {
        return await http.get<T>(path, options);
      } catch (error) {
        // An active Core sends a successful missing result for absent content. Its 404 means this
        // site is pointing at a Core where the pilot endpoint itself is unavailable.
        if ((error as { status?: number } | null)?.status === 404) {
          throw Object.assign(new Error('Public content preview is unavailable'), { status: 503 });
        }
        throw error;
      }
    },
  });
}
