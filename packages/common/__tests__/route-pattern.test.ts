import assert from "node:assert/strict";
import test from "node:test";
import {
    parseRoutePattern,
    matchRoutePattern,
    compareRouteSpecificity,
    findBestRouteMatch,
    simulateRouteMatch,
    routePatternsOverlap,
    matchShellReservedRoute,
    matchPrimaryRendererAsset,
    isReservedRootedPattern,
    isPrimaryRendererAssetRootedPattern,
} from "../utils/route-pattern";
import { isGatewayScope } from "../utils/gateway-scope";

const parse = (raw: string) => {
    const parsed = parseRoutePattern(raw);
    assert.ok(parsed, `pattern 应可解析: ${raw}`);
    return parsed!;
};

test("语法:静态/参数/通配/根可解析,非法形态拒绝", () => {
    assert.equal(parseRoutePattern("/blog")?.shape, "/blog");
    assert.equal(parseRoutePattern("/products/:id")?.shape, "/products/:p1");
    assert.equal(parse("/blog/*").segments[1].kind, "wildcard");
    assert.equal(parse("/").segments.length, 0);
    assert.equal(parseRoutePattern("/_next/static/*")?.shape, "/_next/static/*");
    assert.equal(parseRoutePattern("/robots.txt")?.shape, "/robots.txt");
    assert.equal(parseRoutePattern("/favicon.ico")?.shape, "/favicon.ico");
    assert.equal(parseRoutePattern("/apple-touch-icon.png")?.shape, "/apple-touch-icon.png");
    assert.equal(parseRoutePattern("/sitemap_index.xml")?.shape, "/sitemap_index.xml");
    assert.equal(parse("/_next/static/*").assetCompanion, null);
    assert.equal(parse("/_next/*").assetCompanion, null);
    assert.equal(parse("/robots.txt/*").assetCompanion, null);
    assert.equal(parseRoutePattern("/blog/*/x"), null); // 通配非结尾
    assert.equal(parseRoutePattern("/Blog"), null); // 大写
    assert.equal(parseRoutePattern("blog"), null); // 无前导斜杠
    assert.equal(parseRoutePattern("/blog/"), null); // 尾斜杠不收
    assert.equal(parseRoutePattern("/a//b"), null); // 空段
    assert.equal(parseRoutePattern(`/${"x".repeat(201)}`), null); // 超长
    assert.equal(parseRoutePattern("/."), null); // 禁止前导点
    assert.equal(parseRoutePattern("/.."), null); // 禁止遍历
    assert.equal(parseRoutePattern("/.well-known/apps"), null); // 禁止隐藏/协议段
    assert.equal(parseRoutePattern("/.env"), null);
    assert.equal(parseRoutePattern("/file."), null); // 禁止尾点
    assert.equal(parseRoutePattern("/foo..bar"), null); // 禁止双点
    assert.equal(parseRoutePattern("/_"), null); // 纯下划线无字母数字
    assert.equal(parseRoutePattern("/__"), null);
});

test("形状归一:参数名不参与唯一性", () => {
    assert.equal(parse("/:locale/blog/*").shape, parse("/:lang/blog/*").shape);
    assert.notEqual(parse("/:a/x").shape, parse("/:a/y").shape);
});

test("资产伴生:通配命名空间得 /*-static/*,精确条目无伴生", () => {
    assert.equal(parse("/blog/*").assetCompanion, "/blog-static/*");
    assert.equal(parse("/:locale/blog/*").assetCompanion, "/:locale/blog-static/*");
    assert.equal(parse("/blog").assetCompanion, null);
    assert.equal(parse("/*").assetCompanion, null);
});

test("匹配:通配零段或更多,参数单段,静态逐字", () => {
    const namespace = parse("/blog/*");
    assert.ok(matchRoutePattern(namespace, "/blog"));
    assert.ok(matchRoutePattern(namespace, "/blog/a/b"));
    assert.ok(!matchRoutePattern(namespace, "/blogx"));
    assert.ok(matchRoutePattern(parse("/products/:id"), "/products/42"));
    assert.ok(!matchRoutePattern(parse("/products/:id"), "/products/42/x"));
    assert.ok(matchRoutePattern(parse("/"), "/"));
    assert.ok(matchRoutePattern(parse("/*"), "/anything/deep"));
});

test("优先级:静态 > 参数 > 通配,精确压过同形 /* 扩展", () => {
    assert.ok(compareRouteSpecificity(parse("/blog/new"), parse("/blog/:slug")) > 0);
    assert.ok(compareRouteSpecificity(parse("/blog/:slug"), parse("/blog/*")) > 0);
    assert.ok(compareRouteSpecificity(parse("/blog/*"), parse("/*")) > 0);
    assert.ok(compareRouteSpecificity(parse("/blog"), parse("/blog/*")) > 0);
    assert.ok(compareRouteSpecificity(parse("/blog/:slug/comments"), parse("/blog/:slug/*")) > 0);
});

test("spec 场景:具体度裁决", () => {
    const entries = [
        { key: "ns", pathPattern: "/blog/*" },
        { key: "slug", pathPattern: "/blog/:slug" },
        { key: "fresh", pathPattern: "/blog/new" },
    ];
    assert.equal(findBestRouteMatch("/blog/new", entries)?.key, "fresh");
    assert.equal(findBestRouteMatch("/blog/abc", entries)?.key, "slug");
    assert.equal(findBestRouteMatch("/blog/a/b", entries)?.key, "ns");
});

test("spec 场景:通配不吞具体条目与保留路由", () => {
    const entries = [
        { key: "fallback", pathPattern: "/*" },
        { key: "docs", pathPattern: "/docs/*" },
    ];
    assert.equal(findBestRouteMatch("/docs/x", entries)?.key, "docs");
    assert.equal(findBestRouteMatch("/auth/callback", entries), null); // 保留路由压过 /*
    assert.equal(findBestRouteMatch("/profile", entries), null);
    assert.equal(findBestRouteMatch("/whatever", entries)?.key, "fallback");
});

test("spec 场景:组合达成默认目标", () => {
    const entries = [
        { key: "custom", pathPattern: "/*" },
        { key: "docs", pathPattern: "/docs/*" },
    ];
    assert.equal(findBestRouteMatch("/docs/guide", entries)?.key, "docs");
    assert.equal(findBestRouteMatch("/pricing", entries)?.key, "custom");
    assert.equal(findBestRouteMatch("/", entries)?.key, "custom"); // 无 home 精确条目时 /* 兜住根
    assert.equal(findBestRouteMatch("/", [{ key: "home", pathPattern: "/" }, ...entries])?.key, "home"); // home 精确条目胜出
});

test("保留路由清单:段边界前缀,注册侧拒绝保留根", () => {
    assert.equal(matchShellReservedRoute("/auth/callback"), "/auth");
    assert.equal(matchShellReservedRoute("/api/x"), "/api");
    assert.equal(matchShellReservedRoute("/authx"), null);
    assert.equal(isReservedRootedPattern("/profile"), "/profile");
    assert.equal(isReservedRootedPattern("/auth/*"), "/auth");
    assert.equal(isReservedRootedPattern("/*"), null);
    assert.equal(isReservedRootedPattern("/:id"), null);
});

test("资产伴生在分发中生效", () => {
    const entries = [{ key: "blog", pathPattern: "/blog/*" }];
    assert.equal(findBestRouteMatch("/blog-static/logo.png", entries)?.key, "blog");
    assert.equal(findBestRouteMatch("/blog-static/logo.png", entries)?.viaAsset, true);
});

test("试配:命中链与分发一致,保留路由标注", () => {
    const entries = [
        { key: "fallback", pathPattern: "/*" },
        { key: "docs", pathPattern: "/docs/*" },
    ];
    const chain = simulateRouteMatch("/docs/x", entries);
    assert.equal(chain.matchedKey, "docs");
    assert.equal(chain.considered.length, 2);
    assert.ok(chain.considered.some((item) => item.key === "fallback" && item.shadowed));
    const reserved = simulateRouteMatch("/auth/callback", entries);
    assert.equal(reserved.reserved, "/auth");
    assert.equal(reserved.matchedKey, null);
});

test("遮蔽判定:结构化重叠", () => {
    assert.ok(routePatternsOverlap("/blog", "/blog/*"));
    assert.ok(routePatternsOverlap("/blog/new", "/blog/:slug"));
    assert.ok(routePatternsOverlap("/*", "/docs/*"));
    assert.ok(routePatternsOverlap("/:locale/blog/*", "/zh/blog/*"));
    assert.ok(!routePatternsOverlap("/blog", "/blog/:slug"));
    assert.ok(!routePatternsOverlap("/blog/a", "/blog/b"));
    assert.ok(!routePatternsOverlap("/blog/:x", "/blog/a/b"));
});

test("统一 scope 保留词拒绝 8 项历史差异并接受合法业务 slug", () => {
    for (const reserved of ["site-oidc", "metrics-lite", "login", "register", "captcha", "update", "m", "oss"]) {
        assert.equal(isGatewayScope(reserved), false, `${reserved} should be reserved`);
    }
    for (const valid of ["commerce", "notes", "shop-demo"]) {
        assert.equal(isGatewayScope(valid), true, `${valid} should be allowed`);
    }
});

test("主域渲染器保留资源精确匹配并允许逻辑/映射域显式匹配", () => {
    assert.equal(matchPrimaryRendererAsset("/_next"), "/_next");
    assert.equal(matchPrimaryRendererAsset("/_next/static/chunk.js"), "/_next");
    assert.equal(matchPrimaryRendererAsset("/favicon.ico"), "/favicon.ico");
    assert.equal(matchPrimaryRendererAsset("/_nextfoo"), null);
    assert.equal(matchPrimaryRendererAsset("/favicon.ico/extra"), null);

    assert.equal(isPrimaryRendererAssetRootedPattern("/_next/*"), "/_next");
    assert.equal(isPrimaryRendererAssetRootedPattern("/_next/static/*"), "/_next");
    assert.equal(isPrimaryRendererAssetRootedPattern("/favicon.ico"), "/favicon.ico");
    assert.equal(isPrimaryRendererAssetRootedPattern("/favicon.ico/*"), "/favicon.ico");
    assert.equal(isPrimaryRendererAssetRootedPattern("/shop/*"), null);

    const entries = [
        { key: "fallback", pathPattern: "/*" },
        { key: "mapped-assets", pathPattern: "/_next/static/*" },
        { key: "mapped-icon", pathPattern: "/favicon.ico" },
    ];
    assert.equal(findBestRouteMatch("/_next/static/a.js", entries), null);
    assert.equal(findBestRouteMatch("/favicon.ico", entries), null);
    assert.equal(simulateRouteMatch("/_next/static/a.js", entries).reserved, "/_next");
    assert.equal(simulateRouteMatch("/favicon.ico", entries).reserved, "/favicon.ico");
    assert.equal(findBestRouteMatch("/_next/static/a.js", entries, { includePrimaryRendererAssets: true })?.key, "mapped-assets");
    assert.equal(findBestRouteMatch("/favicon.ico", entries, { includePrimaryRendererAssets: true })?.key, "mapped-icon");
    assert.equal(findBestRouteMatch("/favicon.ico/extra", entries)?.key, "fallback");

    for (const secretPath of [
        "/.well-known/mosaic-manifest",
        "/.well-known/mosaic-mf/sdk/1.0.0/node/remoteEntry.js",
        "/.well-known/mosaic-install",
        "/.well-known/%6dosaic-manifest",
    ]) {
        assert.equal(matchShellReservedRoute(secretPath), "/.well-known", secretPath);
        assert.equal(findBestRouteMatch(secretPath, entries, { includePrimaryRendererAssets: true }), null, secretPath);
    }
});
