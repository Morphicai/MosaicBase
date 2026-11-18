import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openComments } from './comments-store.mjs';

test('comment states are isolated by article and remain after reopening the database', t => {
  const dir = mkdtempSync(join(tmpdir(),'blog-comments-test-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'comments.sqlite');
  let store = openComments(file);
  t.after(() => store.close());
  const by = { article:{id:'3',title:'Example'},locale:'zh-CN',user:{userId:'r1',nickname:'Reader',email:'private@example.test'},realmKey:'default-client',body:'<script>plain text</script>' };
  const { id,status } = store.submit(by);
  assert.equal(status,'pending');
  assert.deepEqual(store.listPublic('3'),[]);
  assert.equal(store.list('pending',null).items[0].revision,1);
  store.moderate({id,revision:1,action:'approve',moderator:'admin'});
  assert.throws(() => store.moderate({id,revision:1,action:'delete',moderator:'admin'}),{code:'STALE_COMMENT'});
  store.close();
  store = openComments(file);
  assert.deepEqual(store.listPublic('3').map(row => Object.keys(row)),[['author_name','body','created_at']]);
  assert.equal(store.listPublic('3')[0].body,by.body);
  assert.deepEqual(store.listPublic('4'),[]);
  store.moderate({id,revision:2,action:'hide',moderator:'admin'});
  assert.deepEqual(store.listPublic('3'),[]);
  assert.equal(store.list('hidden',null).items[0].id,id);
  store.moderate({id,revision:3,action:'delete',moderator:'admin'});
  assert.deepEqual(store.list('all',null).items,[]);
  assert(store.submit(by).id > id);
});

test('blank, oversized and anonymous writes fail and submission is bounded per reader', () => {
  const store = openComments(':memory:');
  try {
    const by = { article:{id:'3',title:'Example'},locale:'zh-CN',user:{userId:'r1'},realmKey:'default-client',body:'test',now:1000 };
    assert.throws(() => store.submit({...by,user:null}),{status:401});
    assert.throws(() => store.submit({...by,body:'  '}),{status:400});
    assert.throws(() => store.submit({...by,body:'文'.repeat(1001)}),{status:400});
    for (let n=0; n<10; n++) store.submit(by);
    assert.throws(() => store.submit(by),{status:429});
    assert.equal(store.submit({...by,user:{userId:'r2'}}).status,'pending');
  } finally { store.close(); }
});
