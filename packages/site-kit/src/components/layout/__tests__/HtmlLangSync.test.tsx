/**
 * 软导航时 `<html lang>` 跟随 URL（portal-content-rendering：语言切换后文档语言同步）。
 *
 * 这个包的 Jest 是 node 环境、没有 jsdom，所以这里 mock `usePathname`，让 `useEffect`
 * 立即执行，并用一个假的 `document` 观察写入。真实浏览器里的软导航由 8.x 的实测覆盖。
 */
let pathname = "/zh-CN/blog";

jest.mock("next/navigation", () => ({ usePathname: () => pathname }));
jest.mock("react", () => ({
    ...jest.requireActual("react"),
    useEffect: (effect: () => void) => effect(),
}));

type FakeDocument = { documentElement: { lang: string; writes: number } };

function fakeDocument(initial: string): FakeDocument {
    let lang = initial;
    const documentElement = {
        writes: 0,
        get lang() {
            return lang;
        },
        set lang(value: string) {
            lang = value;
            this.writes += 1;
        },
    };
    return { documentElement } as FakeDocument;
}

async function render(path: string, initialLang: string) {
    pathname = path;
    const doc = fakeDocument(initialLang);
    (global as unknown as { document: FakeDocument }).document = doc;
    const { default: HtmlLangSync } = await import("../HtmlLangSync");
    HtmlLangSync();
    return doc.documentElement;
}

afterEach(() => {
    delete (global as unknown as { document?: unknown }).document;
});

describe("HtmlLangSync", () => {
    it("sets lang to the language in the URL after a soft navigation", async () => {
        const html = await render("/en-US/blog", "zh-CN");
        expect(html.lang).toBe("en-US");
    });

    it("follows the language on the home page and on article pages", async () => {
        expect((await render("/en-US", "zh-CN")).lang).toBe("en-US");
        expect((await render("/en-US/blog/hello", "zh-CN")).lang).toBe("en-US");
    });

    it("does not write when the language is already right", async () => {
        const html = await render("/zh-CN/blog", "zh-CN");
        expect(html.writes).toBe(0);
    });

    it("leaves lang alone on a page that has no language prefix", async () => {
        const html = await render("/products", "zh-CN");
        expect(html.lang).toBe("zh-CN");
        expect(html.writes).toBe(0);
    });

    it("renders nothing", async () => {
        pathname = "/en-US";
        (global as unknown as { document: FakeDocument }).document = fakeDocument("zh-CN");
        const { default: HtmlLangSync } = await import("../HtmlLangSync");
        expect(HtmlLangSync()).toBeNull();
    });
});
