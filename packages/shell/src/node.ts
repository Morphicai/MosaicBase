import { createModuleLoader } from './bootstrap';
import type { LoadModule } from './contracts';
// The enhanced runtime loads CommonJS containers in Node. The Node webpack plugin
// belongs to producer builds, not an unbundled host (it expects __webpack_require__).
export function createNodeModuleLoader(options: { timeoutMs?: number } = {}): { load: LoadModule } {
  return createModuleLoader({ target: 'node', ...options });
}
