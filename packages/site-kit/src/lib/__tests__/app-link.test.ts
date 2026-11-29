import { hrefAppRoot, isAppLocal } from '../app-link';

describe('hrefAppRoot', () => {
    it('home and language home are the empty root', () => {
        expect(hrefAppRoot('/')).toBe('');
        expect(hrefAppRoot('/en-US')).toBe('');
        expect(hrefAppRoot('/zh-CN/')).toBe('');
    });

    it('strips the language prefix and takes the first segment', () => {
        expect(hrefAppRoot('/en-US/blog/why')).toBe('blog');
        expect(hrefAppRoot('/blog/why')).toBe('blog');
        expect(hrefAppRoot('/docs/getting-started')).toBe('docs');
    });

    it('query and hash do not leak into the root', () => {
        expect(hrefAppRoot('/docs?locale=en-US')).toBe('docs');
        expect(hrefAppRoot('/en-US/blog?page=2#top')).toBe('blog');
    });

    it('external and non-path hrefs have no app root', () => {
        expect(hrefAppRoot('https://example.com/x')).toBeNull();
        expect(hrefAppRoot('//cdn.example.com/x')).toBeNull();
        expect(hrefAppRoot('mailto:a@b.c')).toBeNull();
        expect(hrefAppRoot('tel:+123')).toBeNull();
        expect(hrefAppRoot('#top')).toBeNull();
    });
});

describe('isAppLocal', () => {
    it('same namespace root and same language is always local (no config needed)', () => {
        expect(isAppLocal('/en-US/blog/a', [], '/en-US/blog/b')).toBe(true);
        expect(isAppLocal('/docs?locale=zh-CN', [], '/docs/getting-started')).toBe(true);
        expect(isAppLocal('/en-US', [], '/en-US/blog')).toBe(false);
    });

    it('cross-language prefixes are never local: shared chrome lives in the root layout, which soft navigation cannot re-render', () => {
        // 语言切换 / 译文链接:跨语言 = 跨文档边界,必须整页加载,否则铬停在旧语言
        expect(isAppLocal('/zh-CN/blog/a', [], '/en-US/blog/b')).toBe(false);
        expect(isAppLocal('/zh-CN', [], '/en-US')).toBe(false);
        expect(isAppLocal('/en-US', [], '/zh-CN')).toBe(false);
        // 同语言同根不受影响
        expect(isAppLocal('/en-US/blog/a', [], '/en-US/blog/b')).toBe(true);
        // 无前缀页面(文档、个人中心)与有前缀页面互链:语言门不拦,按根规则裁决
        expect(isAppLocal('/docs/getting-started', ['docs'], '/en-US/blog')).toBe(true);
        expect(isAppLocal('/profile', [], '/en-US/blog')).toBe(false);
    });

    it('switches the document between fixed and visitor languages in the same section', () => {
        expect(isAppLocal('/blog', ['blog'], '/en-US/blog/a')).toBe(false);
        expect(isAppLocal('/en-US/blog/a', ['blog'], '/blog')).toBe(false);
    });

    it('declared app roots widen locality to cross-namespace links', () => {
        const roots = ['blog', 'docs', 'activity'];
        // zone-content 的 blog → docs:跨命名空间但同应用
        expect(isAppLocal('/docs/getting-started', roots, '/en-US/blog')).toBe(true);
        // 指向 shell 的首页/个人中心:不在本应用清单里 → 整页加载
        expect(isAppLocal('/en-US', roots, '/en-US/blog')).toBe(false);
        expect(isAppLocal('/profile', roots, '/en-US/blog')).toBe(false);
    });

    it('external hrefs are never local', () => {
        expect(isAppLocal('https://example.com', ['blog'], '/en-US/blog')).toBe(false);
    });

    it('未声明 appRoots 时安全降级:只剩同根软导航', () => {
        expect(isAppLocal('/en-US/blog/a', [], '/en-US/blog/b')).toBe(true);
        expect(isAppLocal('/products', [], '/en-US/blog')).toBe(false);
    });
});
