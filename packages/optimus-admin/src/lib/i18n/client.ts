"use client";

import { useSyncExternalStore } from "react";
import {
    DEFAULT_LANGUAGE,
    getLanguagePreference,
    setLanguagePreference,
    subscribeLanguage,
    t,
    type AdminLanguage,
} from "./index";

/**
 * 订阅当前界面语言，并返回绑定了该语言的取词函数。
 *
 * 用 `useSyncExternalStore` 而不是 `useState` + `useEffect`：语言是外部存储
 * （`localStorage`）里的值，`useSyncExternalStore` 正是为这种情形设计的，能同时
 * 给服务端渲染一个稳定快照（默认语言）与客户端一个可订阅快照，避免 hydration
 * 不匹配。服务端快照固定为默认语言——首屏以默认语言渲染，客户端接管后立刻切到
 * 运营者选择的语言。
 */
export function useAdminLanguage(): {
    language: AdminLanguage;
    setLanguage: (language: AdminLanguage) => void;
    t: (key: string, params?: Record<string, string | number>) => string;
} {
    // `getLanguagePreference` 的返回类型就是 `AdminLanguage`（`i18n/index.ts`
    // 里对 localStorage 的值做了校验），服务端快照固定为默认语言。
    const language = useSyncExternalStore<AdminLanguage>(
        subscribeLanguage,
        getLanguagePreference,
        () => DEFAULT_LANGUAGE,
    );
    return {
        language,
        setLanguage: setLanguagePreference,
        t: (key, params) => t(key, language, params),
    };
}
