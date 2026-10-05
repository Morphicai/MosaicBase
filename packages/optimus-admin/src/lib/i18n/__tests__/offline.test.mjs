/**
 * 后台界面字典不依赖 CMS（任务 4.6 / 6.4 场景 3）。
 *
 * 需求是「CMS 离线时后台仍能显示登录、导航和错误提示」。要做到这一点，取词必须
 * 是本地行为。本文件在**请求必然失败**的前提下断言关键文案仍能取到——用
 * `node --test` 而非 jest，与本包既有的字典校验测试一致，不新增依赖。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const dict = (name) => JSON.parse(readFileSync(join(here, "..", name), "utf8"));
const zh = dict("zh-CN.json");
const en = dict("en-US.json");

/** 与 `index.ts` 的 `t()` 同语义：请求语言缺失时回退默认语言，再缺失则可见标记。 */
const t = (key, language, params) => {
    const text = (language === "en-US" ? en : zh)[key] ?? zh[key];
    if (text === undefined) return `⟦${key}⟧`;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (match, name) =>
        name in params ? String(params[name]) : match,
    );
};

const LOGIN_SURFACE = [
    "login.title.text",
    "login.account.label",
    "login.password.label",
    "login.captcha.label",
    "login.offline.error",
    "login.offline.retry",
    "shell.nav.aria",
    "shell.logout.failed",
    "error.offline.title",
    "notfound.title.text",
];

test("the login and error surfaces resolve in both languages without any request", () => {
    for (const language of ["zh-CN", "en-US"]) {
        for (const key of LOGIN_SURFACE) {
            const value = t(key, language);
            assert.ok(value.length > 0, `${key} is empty in ${language}`);
            assert.ok(!value.includes("⟦"), `${key} is untranslated in ${language}`);
        }
    }
});

test("the same key reads differently in the two languages", () => {
    for (const key of LOGIN_SURFACE) {
        assert.notEqual(t(key, "zh-CN"), t(key, "en-US"), `${key} is identical in both languages`);
    }
});

test("an unknown key is marked visibly instead of rendering blank", () => {
    assert.equal(t("does.not.exist", "zh-CN"), "⟦does.not.exist⟧");
});

test("placeholders are substituted and unknown ones left intact", () => {
    assert.ok(t("content.pager.summary", "zh-CN", { total: 3, page: 2 }).includes("3"));
    assert.ok(!t("content.pager.summary", "zh-CN", { total: 3, page: 2 }).includes("{total}"));
    assert.ok(t("content.pager.summary", "zh-CN", { total: 3 }).includes("{page}"));
});
