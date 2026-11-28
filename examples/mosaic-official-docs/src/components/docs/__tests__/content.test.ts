import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { documents, groups, docHref, docLocale, documentForPath, searchDocuments } from '../content';
import { examples } from '../examples';
import { pageLanguage } from '@mosaic-base/site-kit';

describe('published documentation content', () => {
  it('has unique real routes and bilingual section content', () => {
    expect(new Set(documents.map(item => item.id)).size).toBe(documents.length);
    expect(new Set(documents.map(item => item.path)).size).toBe(documents.length);
    for (const document of documents) {
      expect(document.group in groups).toBe(true);
      const path = resolve(__dirname, '../../../app/(docs)', document.path.slice(1), 'page.tsx');
      expect(existsSync(path)).toBe(true);
      expect(readFileSync(path, 'utf8')).toContain(`id="${document.id}"`);
      expect(new Set(document.sections.map(section => section.id)).size).toBe(document.sections.length);
      for (const locale of ['zh-CN', 'en-US'] as const) {
        expect(document.title[locale].length).toBeGreaterThan(2);
        expect(document.summary[locale].length).toBeGreaterThan(15);
        for (const section of document.sections) {
          expect(section.title[locale]).toBeTruthy();
          expect(Boolean(section.paragraphs?.length || section.items?.length || section.live)).toBe(true);
          for (const link of section.links || []) {
            if (link.href.startsWith('/docs')) expect(documentForPath(link.href.split('#')[0])).toBeDefined();
          }
          if (section.example) expect(examples[section.example]).toContain('import ');
        }
      }
    }
  });
  it('searches actual localized sections and code, without old sample results', () => {
    const matches = searchDocuments('cacheTtlMs', 'en-US');
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) expect(documents).toContain(match.document);
    expect(searchDocuments('私有媒体', 'zh-CN').some(match => match.document.id === 'media')).toBe(true);
    expect(searchDocuments('Python SDK', 'en-US')).toEqual([]);
    expect(searchDocuments('Webhook', 'en-US')).toEqual([]);
    expect(searchDocuments('   ', 'en-US')).toEqual([]);
    expect(searchDocuments('<script>', 'en-US')).toEqual([]);
  });
  it('preserves document locale and anchors without rewriting external application links', () => {
    expect(docHref('/docs/sdk/i18n#cache-and-fallback', 'zh-CN')).toBe('/docs/sdk/i18n?locale=zh-CN#cache-and-fallback');
    expect(docHref('/docs?locale=en-US', 'zh-CN')).toBe('/docs?locale=zh-CN');
    expect(docHref('/auth', 'zh-CN')).toBe('/auth');
    expect(docHref('https://example.test/docs', 'zh-CN')).toBe('https://example.test/docs');
    expect(docLocale('fr-FR')).toBe('en-US');
  });
  it('uses documentation locale separately from content language routes', () => {
    expect(pageLanguage('/docs', new URLSearchParams('locale=zh-CN'))).toBe('zh-CN');
    expect(pageLanguage('/docs/sdk/i18n', new URLSearchParams())).toBe('en-US');
    expect(pageLanguage('/docs', new URLSearchParams('locale=fr-FR'))).toBe('en-US');
    expect(pageLanguage('/zh-CN/blog', new URLSearchParams('locale=en-US'))).toBe('zh-CN');
    expect(pageLanguage('/profile', new URLSearchParams('locale=zh-CN'))).toBeNull();
  });
});
