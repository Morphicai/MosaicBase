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
  const {rowRevision:moduleRevision,...module}=await request('federation/modules/mosaic-site-i18n-browser');
  const selectedModule=await request('federation/modules','POST',{...module,key:'container-selected-i18n',name:'Container selected translation SDK'});
  const removedModule=await request('federation/modules','POST',{...module,key:'container-reused-key',name:'Deleted control identity'});
  await request('federation/modules/'+removedModule.key,'DELETE',{expectedRevision:removedModule.rowRevision});
  const {rowRevision:appRevision,...application}=await request('federation/applications/mosaic-site');
  const selectedApp=await request('federation/applications/mosaic-site','PUT',{...application,expectedRevision:appRevision,browser:{...application.browser,bindings:{...application.browser.bindings,'i18n.messages':selectedModule.key}}});
  const impactInput={config:{...site.config,defaultLanguage:'en-US',enabledLanguages:['en-US'],copy:{'en-US':site.config.copy['en-US']}},expectedRevision:site.revision};
  const languagePreview=await request('site/language-impact/preview','POST',impactInput);
  await check('candidate images enforce captured word/site/MF revisions and signed language confirmation',async()=>{
    await command('site','PUT',{config:site.config},400);
    await command('site','PUT',{config:site.config,expectedRevision:site.revision-1},409);
    await command('site','PUT',impactInput,409);
    await command('i18n/import','POST',file,400);
    await command('federation/applications/mosaic-site','PUT',{...application,expectedRevision:appRevision},409);
    await command('federation/modules/'+selectedModule.key,'DELETE',{expectedRevision:selectedModule.rowRevision},409);
    const publicConfig=(await(await fetch(portalOrigin+'/api/public/shell/mosaic-site/bootstrap')).json()).data;
    assert.equal(publicConfig.bindings['i18n.messages'],selectedModule.key);assert(!JSON.stringify(publicConfig).includes('rowRevision'));
  });
  return {async verifyPersistent(){
    assert.deepEqual(await request('site'),site);
    const restored=await request('i18n/entries?namespace='+file.namespace);assert.equal(restored.namespaceRevision,words.namespaceRevision);assert.equal(restored.items[0].rowRevision,word.rowRevision);assert.deepEqual(restored.items[0].translations,word.translations);
    assert.deepEqual(await request('federation/applications/mosaic-site'),selectedApp);
    assert.equal((await request('federation/modules/'+selectedModule.key)).rowRevision,selectedModule.rowRevision);
    assert.equal((await request('federation/modules/mosaic-site-i18n-browser')).rowRevision,moduleRevision);
    const recreated=await request('federation/modules','POST',{...module,key:removedModule.key,name:'Recreated control identity'});
    assert(recreated.rowRevision>removedModule.rowRevision);
    await command('federation/modules/'+removedModule.key,'DELETE',{expectedRevision:removedModule.rowRevision},409);
    await request('federation/modules/'+recreated.key,'DELETE',{expectedRevision:recreated.rowRevision});
    const saved=await request('site','PUT',{...impactInput,confirmation:languagePreview.confirmation});
    assert.equal((await fetch(portalOrigin+'/zh-CN')).status,404);
    await request('site','PUT',{config:site.config,expectedRevision:saved.revision});
    const {rowRevision,...fields}=selectedModule;
    await request('federation/modules/'+selectedModule.key,'PUT',{...fields,expectedRevision:rowRevision,name:'Persistent selected SDK'});
    await command('federation/modules/'+selectedModule.key,'PUT',{...fields,expectedRevision:rowRevision},409);
  }};
}
