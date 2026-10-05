import copy from "./portal-copy.json";
import { DEFAULT_LANGUAGE } from "../locale";

/**
 * 门户侧的极小本地字典。
 *
 * 页面上的**可运营文案**来自 CMS（`SiteConfig.copy`），这里只放 CMS 之外、
 * 必须随构建产物一起走的那几条：空状态、加载失败提示、分页按钮、搜索表单标签。
 * 它们不能依赖 CMS——CMS 不可达时正是它们最需要显示的场合（任务 5.6）。
 *
 * 与后台字典共用同一套键约定，但**不共用文件**：后台字典是管理员界面文案，
 * 门户字典是访客界面文案，两者的评审人与变更节奏都不同。
 */
const dictionaries = copy as Record<string, Record<string, string>>;

export function portalT(
    key: string,
    language: string = DEFAULT_LANGUAGE,
): string {
    const value =
        dictionaries[language]?.[key] ?? dictionaries[DEFAULT_LANGUAGE]?.[key];
    // 缺失键可见化：与后台字典同一约定，避免漏译被当成「本来就没有」。
    return value ?? `⟦${key}⟧`;
}
