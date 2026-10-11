import type { Dictionary } from "./dictionary";
import zh from "./messages/zh-CN.json";

export type InterfaceKey = keyof Dictionary["adminUi"];
export function interfaceText(dictionary: Dictionary) {
  return (key: InterfaceKey, values: Record<string, unknown> = {}) => {
    const message = dictionary.adminUi[key] ?? zh.adminUi[key] ?? `[${key}]`;
    return message.replace(/\{([a-z][a-z0-9]*)\}/g, (marker, name) =>
      Object.hasOwn(values, name) ? String(values[name] ?? "") : marker,
    );
  };
}
