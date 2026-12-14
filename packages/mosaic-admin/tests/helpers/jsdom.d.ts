// jsdom 16 does not ship TypeScript declarations; this describes the test helper's used surface.
declare module "jsdom" {
  export class JSDOM {
    constructor(html: string, options?: { url?: string; pretendToBeVisual?: boolean });
    window: Window & typeof globalThis & { close(): void };
  }
}
