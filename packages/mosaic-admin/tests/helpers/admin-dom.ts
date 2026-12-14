/**
 * Mounts real Admin client components in jsdom so navigation and effects are exercised, not just pure functions.
 * `next/navigation` is replaced with a recording router; `fetch` is replaced per test.
 */
import { JSDOM } from "jsdom";
import { createRequire } from "node:module";

export async function installAdminDom(url = "http://localhost/deployments") {
  const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", { url, pretendToBeVisual: true });
  const window = dom.window;
  const globals = window as unknown as Record<string, unknown>;
  const define = (key: string, value: unknown) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const keepNode = new Set(["AbortController", "AbortSignal", "fetch", "Response", "Request", "Headers", "FormData", "Blob", "File", "FileList",
    "URL", "URLSearchParams", "TextEncoder", "TextDecoder", "ReadableStream", "WritableStream", "TransformStream", "CompressionStream",
    "DecompressionStream", "MessageChannel", "MessagePort", "structuredClone", "queueMicrotask", "setTimeout", "clearTimeout", "setInterval",
    "clearInterval", "atob", "btoa", "performance"]);
  for (const key of Object.getOwnPropertyNames(window)) {
    if (keepNode.has(key)) continue;
    if (["Event", "EventTarget"].includes(key)) { define(key, globals[key]); continue; }
    if (!(key in globalThis)) { try { define(key, globals[key]); } catch { /* read-only global */ } }
  }
  for (const key of ["document", "navigator", "HTMLElement", "Element", "Node", "NodeFilter", "sessionStorage", "location", "history",
    "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "Event", "KeyboardEvent", "MouseEvent",
    "CustomEvent", "DOMParser", "HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLFormElement", "DocumentFragment",
    "SVGElement", "Text", "Comment", "PointerEvent", "FocusEvent", "ResizeObserver", "IntersectionObserver", "HTMLIFrameElement", "ShadowRoot",
    "Document", "Window", "Image"]) if (globals[key] !== undefined) define(key, globals[key]);
  define("window", window); define("self", window); define("IS_REACT_ACT_ENVIRONMENT", true);
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } })) as never;
  window.scrollTo = () => undefined;
  // Radix Select relies on pointer capture, which jsdom does not implement.
  const elementProto = window.Element.prototype as unknown as Record<string, unknown>;
  if (typeof elementProto.hasPointerCapture !== "function") {
    elementProto.hasPointerCapture = () => false;
    elementProto.setPointerCapture = () => undefined;
    elementProto.releasePointerCapture = () => undefined;
    elementProto.scrollIntoView = () => undefined;
  }
  const navigation: string[] = [];
  const require = createRequire(import.meta.url);
  const navigationPath = require.resolve("next/navigation");
  require.cache[navigationPath] = { id: navigationPath, filename: navigationPath, loaded: true, exports: {
    useRouter: () => ({ push: (href: string) => { navigation.push("push " + href); }, replace: (href: string) => { navigation.push("replace " + href); },
      refresh: () => { navigation.push("refresh"); } }),
    useSearchParams: () => new URLSearchParams(), usePathname: () => "/deployments" } } as never;
  const consoleError = console.error;
  console.error = (...args: unknown[]) => {
    const text = args.map(String).join(" ");
    if (!/not wrapped in act|act\(|matchMedia/.test(text)) consoleError(...args);
  };
  const React = (await import("react")).default ?? await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const root = createRoot(window.document.getElementById("root")!);
  return {
    window, React, act, navigation,
    async render(element: unknown) {
      const providersModule = await import("../../src/components/providers") as never as { Providers?: unknown; default?: { Providers?: unknown } };
      const Providers = (providersModule.Providers ?? providersModule.default?.Providers) as never as
        { (props: { children?: import("react").ReactNode; t: unknown; locale: string }): import("react").ReactNode };
      const zh = ((await import("../../src/lib/messages/zh-CN.json")) as never as { default?: unknown }).default;
      await act(async () => { root.render(React.createElement(Providers, { t: zh, locale: "zh-CN", children: element as import("react").ReactNode })); });
    },
    async settle(rounds = 6, delay = 25) { for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, delay)); }); },
    dialog: () => window.document.querySelector("[role=dialog]"),
    text: () => (window.document.querySelector("[role=dialog]")?.textContent ?? "").replace(/\s+/g, " "),
    async click(label: string) {
      const target = [...window.document.querySelectorAll("button")].find(node => (node.textContent ?? "").replace(/\s+/g, " ").trim() === label);
      if (!target) throw new Error("Button not found: " + label + "\n" + [...window.document.querySelectorAll("button")].map(node => node.textContent).join(" | "));
      await act(async () => { target.dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
    },
    /** Opens a Radix Select and picks the option whose text matches. Radix requires pointerType=mouse on the trigger. */
    async select(triggerId: string, optionText: RegExp) {
      const trigger = window.document.querySelector("#" + triggerId);
      if (!trigger) throw new Error("Select trigger not found: " + triggerId);
      await act(async () => {
        const event = new window.MouseEvent("pointerdown", { bubbles: true, button: 0 });
        Object.defineProperty(event, "pointerType", { value: "mouse" });
        trigger.dispatchEvent(event);
      });
      await this.settle(4);
      // Radix opens on pointerdown + pointerup for mouse pointers.
      await act(async () => {
        const event = new window.MouseEvent("pointerup", { bubbles: true, button: 0 });
        Object.defineProperty(event, "pointerType", { value: "mouse" });
        trigger.dispatchEvent(event);
      });
      await this.settle(2);
      const option = [...window.document.querySelectorAll("[role=option]")].find(node => optionText.test(node.textContent ?? ""));
      if (!option) throw new Error("Option not found: " + optionText + " in " + [...window.document.querySelectorAll("[role=option]")].map(node => node.textContent).join(" | "));
      await act(async () => {
        const event = new window.MouseEvent("pointerup", { bubbles: true, button: 0 });
        Object.defineProperty(event, "pointerType", { value: "mouse" });
        option.dispatchEvent(event);
        option.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await this.settle(2);
    },
    async unmount() { await act(async () => { root.unmount(); }); window.close(); console.error = consoleError; },
  };
}

export type AdminDom = Awaited<ReturnType<typeof installAdminDom>>;
