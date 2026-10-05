/**
 * 后台字典的构建期校验（任务 4.2）。
 *
 * 用 `node --test` 而非引入 jest/vitest：本包是一个 Next 应用，此前没有测试
 * 运行器，而仓库里其它零依赖包（`permission` / `database-config` /
 * `cache-contract`）都用 `node --test`，沿用它不新增依赖。
 *
 * 校验的是**字典本身的不变量**，不是界面行为：
 *   1. 两套语言的键集合相等——缺键在运行时只会表现为「静默回退」，
 *      但那意味着另一种语言永远看不到这条文案，必须在构建期拦住；
 *   2. 键名符合约定（3–6 段、小写、点分隔、每段至少 3 字符）；
 *   3. 同一个键在两种语言里的占位符集合相同——否则某语言的文案会留下
 *      未替换的 `{name}`，或参数被白白忽略。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => JSON.parse(readFileSync(join(here, "..", name), "utf8"));

const dictionaries = { "zh-CN": read("zh-CN.json"), "en-US": read("en-US.json") };
const languages = Object.keys(dictionaries);
const KEY_PATTERN = /^[a-z0-9]+(\.[a-z0-9]+){2,5}$/;
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test("every dictionary is non-empty so a missing file cannot pass silently", () => {
    for (const language of languages) {
        assert.ok(Object.keys(dictionaries[language]).length > 0, `${language} is empty`);
    }
});

test("the key sets of both languages are identical", () => {
    const [first, ...rest] = languages;
    const base = new Set(Object.keys(dictionaries[first]));
    for (const language of rest) {
        const keys = new Set(Object.keys(dictionaries[language]));
        const missing = [...base].filter((key) => !keys.has(key));
        const extra = [...keys].filter((key) => !base.has(key));
        assert.deepEqual(missing, [], `${language} is missing keys`);
        assert.deepEqual(extra, [], `${language} has keys absent from ${first}`);
    }
});

test("every key matches the naming convention", () => {
    for (const language of languages) {
        for (const key of Object.keys(dictionaries[language])) {
            assert.ok(KEY_PATTERN.test(key), `${key} in ${language} violates the key convention`);
            for (const segment of key.split(".")) {
                assert.ok(segment.length >= 3, `${key} has a segment shorter than 3 characters`);
            }
        }
    }
});

test("a key never nests under another key that is already a leaf", () => {
    const keys = Object.keys(dictionaries[languages[0]]);
    const set = new Set(keys);
    for (const key of keys) {
        const parts = key.split(".");
        for (let depth = 3; depth < parts.length; depth += 1) {
            const parent = parts.slice(0, depth).join(".");
            assert.ok(!set.has(parent), `${parent} is both a leaf key and a prefix of ${key}`);
        }
    }
});

test("placeholder sets match across languages for every key", () => {
    const [first, ...rest] = languages;
    for (const key of Object.keys(dictionaries[first])) {
        const expected = placeholders(dictionaries[first][key]);
        for (const language of rest) {
            assert.deepEqual(
                placeholders(dictionaries[language][key]),
                expected,
                `${key} has different placeholders in ${language}`,
            );
        }
    }
});

test("no value is empty and no value still contains a raw placeholder name", () => {
    for (const language of languages) {
        for (const [key, value] of Object.entries(dictionaries[language])) {
            assert.equal(typeof value, "string", `${key} in ${language} is not a string`);
            assert.ok(value.trim().length > 0, `${key} in ${language} is blank`);
            assert.ok(!/\{\{\w+\}\}/.test(value), `${key} in ${language} uses {{name}} instead of {name}`);
        }
    }
});
