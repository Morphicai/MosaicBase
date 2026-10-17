import { cookies } from "next/headers";
import zh from "./messages/zh-CN.json";
import en from "./messages/en-US.json";
import { LOCALE_COOKIE } from "./core";
export type Dictionary = typeof zh;
export async function dictionary() {
  const locale: "en-US" | "zh-CN" = (await cookies()).get(LOCALE_COOKIE)?.value === "en-US" ? "en-US" : "zh-CN";
  return { locale, t: (locale === "en-US" ? en : zh) as Dictionary };
}
