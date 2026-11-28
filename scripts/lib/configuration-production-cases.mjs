import assert from 'node:assert/strict';

/** Candidate production images and generated installation identity/data only. */
export async function runConfigurationProductionCases({request,page,origin,portalOrigin,fetch,check}) {
  const command = async (path,method,data,status) => {
    const response=await page.request.fetch(origin+'/api/'+path,{method,headers:{Origin:origin},data});assert.equal(response.status(),status,path);return response;
  };
  const file={namespace:'container-config-proof',mode:'replace',entries:{word:{translations:{'zh-CN':'持久词条','en-US':'Persistent word'}}}};
  const preview=await request('i18n/import/preview','POST',file);
  await request('i18n/import','POST',{...file,expectedNamespaceRevision:preview.expectedNamespaceRevision,previewDigest:preview.previewDigest,previewToken:preview.previewToken});
  const words=await request('i18n/entries?namespace='+file.namespace),word=words.items[0],site=await request('site');
  const registry=await request('mf/registry');
  const impactInput={config:{...site.config,defaultLanguage:'en-US',enabledLanguages:['en-US'],copy:{'en-US':site.config.copy['en-US']}},expectedRevision:site.revision};
  const languagePreview=await request('site/language-impact/preview','POST',impactInput);
  await check('candidate images enforce captured word/site revisions and official MF discovery and signed language confirmation',async()=>{
    await command('site','PUT',{config:site.config},400);
    await command('site','PUT',{config:site.config,expectedRevision:site.revision-1},409);
    await command('site','PUT',impactInput,409);
    await command('i18n/import','POST',file,400);
    const publicConfig=(await(await fetch(portalOrigin+'/api/public/mf/registry')).json()).data;
    assert.equal(publicConfig.revision,registry.revision);
    assert(publicConfig.capabilities['i18n.messages'].entry.startsWith('/mf/'));
    assert(!JSON.stringify(publicConfig).includes('/_mosaic/'));
  });
  return {async verifyPersistent(){
    assert.deepEqual(await request('site'),site);
    const restored=await request('i18n/entries?namespace='+file.namespace);assert.equal(restored.namespaceRevision,words.namespaceRevision);assert.equal(restored.items[0].rowRevision,word.rowRevision);assert.deepEqual(restored.items[0].translations,word.translations);
    assert.equal((await request('mf/registry')).revision,registry.revision);
    const saved=await request('site','PUT',{...impactInput,confirmation:languagePreview.confirmation});
    assert.equal((await fetch(portalOrigin+'/zh-CN')).status,404);
    await request('site','PUT',{config:site.config,expectedRevision:saved.revision});
  }};
}
