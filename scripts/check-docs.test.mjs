import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkDocumentation } from './check-docs.mjs';

function fixture(files, verify) {
  const root = mkdtempSync(join(tmpdir(), 'mosaic-docs-'));
  try {
    execFileSync('git', ['init', '--quiet', root]);
    for (const [name, source] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    verify(checkDocumentation(root));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('current guides accept local links, Unicode/duplicate anchors and application URLs', () => {
  fixture({
    'README.md': '[Guide](docs/start.md?locale=zh-CN#安装)\n[Repeat](docs/start.md#install-1)\n[App](/docs/sdk)\n[Web](https://example.com)\n```md\n[not a link](missing.md)\n```',
    'docs/start.md': '# 安装\n## Install\n## Install',
  }, result => assert.equal(result.ok, true, JSON.stringify(result.issues)));
});

test('HTML architecture links are checked, reproducing the missed auth diagram', () => {
  fixture({ 'docs/ARCHITECTURE.html': '<a href="AUTH_ARCHITECTURE.html">Auth</a>' }, result => {
    assert.equal(result.ok, false);
    assert(result.issues.some(issue => issue.includes('missing docs/AUTH_ARCHITECTURE.html')));
  });
});

test('HTML checks fragment IDs, local assets and inline HTML inside Markdown', () => {
  fixture({
    'docs/view.html': '<h2 id="top">Top</h2><a href="#top">Top</a><img src="image.svg"><a href="#absent">Bad</a>',
    'docs/image.svg': '<svg/>',
    'README.md': '<a href="docs/missing.md">Bad</a>',
  }, result => {
    assert.equal(result.issues.length, 2);
    assert(result.issues.some(issue => issue.includes('view.html#absent')));
    assert(result.issues.some(issue => issue.includes('missing docs/missing.md')));
  });
});

test('source-adjacent package documentation is maintained, not only README files', () => {
  fixture({ 'packages/example/src/guide/API.md': '[Types](missing.ts)' }, result => {
    assert.equal(result.ok, false);
    assert(result.issues.some(issue => issue.includes('missing packages/example/src/guide/missing.ts')));
  });
});

test('reference links and percent-encoded paths are checked', () => {
  fixture({
    'README.md': '[Guide][guide]\n[guide]: docs/With%20Space.md#usage\n[bad]: docs/absent.md',
    'docs/With Space.md': '# Usage',
  }, result => {
    assert.equal(result.issues.length, 1);
    assert(result.issues[0].includes('missing docs/absent.md'));
  });
});

test('frozen records retain old paths while links from current guides remain valid', () => {
  fixture({
    'docs/history/old.md': '[Old source](no-longer-exists.ts)',
    'openspec/changes/archive/old/tasks.md': '- [x] Done\n[Old](missing.md)',
    'packages/brand/design/old/README.md': '[Study](missing.png)',
    'README.md': '[History](docs/history/old.md)\n[Lost](docs/history/absent.md)',
  }, result => {
    assert.equal(result.documents, 1);
    assert.equal(result.issues.length, 1);
    assert(result.issues[0].includes('missing docs/history/absent.md'));
  });
});

test('public guides reject machine-specific paths and repository escapes', () => {
  fixture({ 'README.md': '[Local](/Users/example/private.md)\n[Outside](../outside.md)\n[File](file:///tmp/example.md)' }, result => {
    assert.equal(result.issues.length, 3);
    assert(result.issues.some(issue => issue.includes('link escapes repository')));
  });
});

test('fully checked active changes must still be synchronized and archived', () => {
  fixture({ 'openspec/changes/example/tasks.md': '- [x] Implemented' }, result => {
    assert.equal(result.ok, false);
    assert(result.issues.some(issue => issue.includes('completed change should be synced and archived')));
  });
});
