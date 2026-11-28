import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

// Selectors use the actual SiteConfigForm/FederationManager shadcn controls,
// confirmed by the isolated production ariaSnapshot/screenshots on 2026-10-19.
export async function runSiteMfSafetyCases({page,context,browser,origin,portalOrigin,apiOrigin,artifacts,password,command,check,chooseLanguage}) {
  const send = async (owner,path,method='GET',data,status=200) => {
    const response=await owner.request.fetch(origin+'/api/'+path,{method,headers:{Origin:origin},...(data===undefined?{}:{data})});
    assert.equal(response.status(),status,`${method} ${path}`);return response.json();
  };
  const modal = target=>target.getByRole('dialog');
  const refreshMf = () => page.getByRole('tabpanel',{name:'MF & applications',exact:true}).getByRole('button',{name:'Refresh',exact:true}).click();
  const noOverflow = async target => {
    assert(await target.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert(await modal(target).evaluate(element=>element.scrollWidth<=element.clientWidth+1));
  };
  await chooseLanguage(page,'en-US');await page.setViewportSize({width:1440,height:1000});
  if(await page.evaluate(()=>document.documentElement.classList.contains('dark')))await page.getByRole('button',{name:'Toggle theme',exact:true}).click();
  await command({action:'permissions',perms:['platform:document:read','platform:document:write','platform:service:read','platform:service:write']});
  const other=await browser.newContext({viewport:{width:1440,height:1000}}),second=await other.newPage();
  try {
    await other.request.post(origin+'/api/preferences',{headers:{Origin:origin},data:{locale:'en-US'}});
    await second.goto(origin+'/login');await second.getByLabel('Account',{exact:true}).fill('mosaic-editor');await second.getByLabel('Password',{exact:true}).fill(password);await second.getByRole('button',{name:'Sign in',exact:true}).click();await second.waitForURL(origin+'/');
    await second.goto(origin+'/site');await second.getByRole('tab',{name:'SEO',exact:true}).click();await second.locator('#site-seo-title-en-US').fill('Retained SEO input');
    const original=await send(context,'site'),config=structuredClone(original.config);config.copy['en-US'].name='Other operator brand';
    await send(context,'site','PUT',{config,expectedRevision:original.revision});
    await second.getByRole('button',{name:'Save all',exact:true}).click();
    await check('site stale SEO input is retained and cannot overwrite a different operator brand',async()=>{
      await second.getByRole('button',{name:'Compare latest content',exact:true}).waitFor();
      assert.equal(await second.locator('#site-seo-title-en-US').inputValue(),'Retained SEO input');
      assert.equal((await send(context,'site')).config.copy['en-US'].name,'Other operator brand');
    });
    await second.getByRole('button',{name:'Compare latest content',exact:true}).click();await modal(second).getByRole('button',{name:'Use server version',exact:true}).waitFor();
    await second.screenshot({path:join(artifacts,'site-conflict-comparison.png'),fullPage:true});
    await second.setViewportSize({width:360,height:800});await noOverflow(second);
    await second.keyboard.press('Escape');await modal(second).waitFor({state:'hidden'});
    assert.equal(await second.locator('#site-seo-title-en-US').inputValue(),'Retained SEO input');
    await second.getByRole('button',{name:'Compare latest content',exact:true}).click();await modal(second).getByRole('button',{name:'Use server version',exact:true}).click();
    await second.getByRole('tab',{name:'Brand',exact:true}).click();await second.locator('#site-name-en-US').fill('Unsaved language copy');
    await second.getByRole('tab',{name:'Language',exact:true}).click();await second.getByRole('checkbox',{name:'English',exact:true}).uncheck();await second.getByRole('checkbox',{name:'English',exact:true}).check();
    await second.getByRole('tab',{name:'Brand',exact:true}).click();
    await check('toggling a language off/on before saving retains its local copy',async()=>assert.equal(await second.locator('#site-name-en-US').inputValue(),'Unsaved language copy'));
    await second.reload();await second.getByRole('tab',{name:'Language',exact:true}).click();await second.getByRole('checkbox',{name:'English',exact:true}).uncheck();await second.getByRole('button',{name:'Save all',exact:true}).click();
    await modal(second).getByRole('button',{name:'Confirm and save',exact:true}).waitFor();
    await check('language preview discloses published article and site-copy effects in the actual mobile dialog',async()=>{
      assert.match(await modal(second).innerText(),/Site names, descriptions and SEO copy will be removed/);await noOverflow(second);
      await second.screenshot({path:join(artifacts,'site-language-impact-mobile.png'),fullPage:true});
    });
    const article=await send(context,'articles','POST',{commandId:randomUUID(),title:'New language impact',slug:'new-language-impact',categoryId:1,language:'en-US',content:'<p>Retained publication</p>'});
    await send(context,`articles/${article.id}/publish`,'POST',{commandId:randomUUID(),expectedRevision:article.editRevision,versionId:article.versionId});
    await modal(second).getByRole('button',{name:'Confirm and save',exact:true}).click();
    await check('publishing after a language preview invalidates that confirmation without changing site settings',async()=>{
      await second.getByRole('button',{name:'Preview again',exact:true}).waitFor();assert.equal(await second.getByRole('checkbox',{name:'English',exact:true}).isChecked(),false);
      assert((await send(context,'site')).config.enabledLanguages.includes('en-US'));assert.equal((await fetch(portalOrigin+'/en-US/blog/new-language-impact')).status,200);
    });
    await second.getByRole('button',{name:'Preview again',exact:true}).click();await second.getByRole('button',{name:'Save all',exact:true}).click();await modal(second).getByRole('button',{name:'Confirm and save',exact:true}).waitFor();
    await modal(second).getByRole('button',{name:'Keep my input',exact:true}).click();
    if(!await second.evaluate(()=>document.documentElement.classList.contains('dark')))await second.getByRole('button',{name:'Toggle theme',exact:true}).click();
    await second.waitForFunction(()=>document.documentElement.classList.contains('dark'));
    await second.getByRole('button',{name:'Save all',exact:true}).click();await modal(second).getByRole('button',{name:'Confirm and save',exact:true}).waitFor();
    await second.screenshot({path:join(artifacts,'site-language-impact-dark.png'),fullPage:true});
    await modal(second).getByRole('button',{name:'Confirm and save',exact:true}).click();await second.getByRole('alert').getByText('Saved',{exact:true}).waitFor();
    await check('confirmed language disable keeps the article, makes its language URL unavailable and restores access on re-enable',async()=>{
      assert.equal((await fetch(portalOrigin+'/en-US/blog/new-language-impact')).status,404);
      const current=await send(context,'site');await send(context,'site','PUT',{config:config,expectedRevision:current.revision});
      assert.equal((await fetch(portalOrigin+'/en-US/blog/new-language-impact')).status,200);
      const resolved=(await(await fetch(apiOrigin+'/api/public/site?language=en-US')).json()).data;assert.equal(resolved.name,'Other operator brand');assert.equal(resolved.revision,undefined);assert.equal(resolved.config,undefined);
    });
    await chooseLanguage(page,'en-US');await page.goto(origin+'/services');await page.getByRole('tab',{name:'MF & applications',exact:true}).click();
    const source=await send(context,'federation/modules/mosaic-default-site-messages-browser');
    await page.getByRole('button',{name:'Register MF module',exact:true}).click();
    await modal(page).getByLabel('Key',{exact:true}).fill('configuration-sdk');await modal(page).getByLabel('Name',{exact:true}).fill('Configuration SDK');await modal(page).getByLabel('Manifest URL',{exact:true}).fill(source.entry);await modal(page).getByLabel('Export',{exact:true}).fill(source.expose);
    await modal(page).getByRole('button',{name:'Save',exact:true}).click();await modal(page).waitFor({state:'hidden'});
    const row=page.getByTestId('mf-configuration-sdk');await row.getByRole('button',{name:'Edit',exact:true}).click();await modal(page).getByLabel('Name',{exact:true}).fill('Retained module name');
    const {rowRevision,...fields}=await send(context,'federation/modules/configuration-sdk');
    await send(context,'federation/modules/configuration-sdk','PUT',{...fields,name:'Server module name',expectedRevision:rowRevision});
    await modal(page).getByRole('button',{name:'Save',exact:true}).click();
    await check('stale MF module edit preserves input and requires explicit comparison/adoption',async()=>{
      await modal(page).getByRole('button',{name:'Review latest values',exact:true}).waitFor();assert.equal(await modal(page).getByLabel('Name',{exact:true}).inputValue(),'Retained module name');assert.equal(await modal(page).getByRole('button',{name:'Save',exact:true}).isDisabled(),true);
    });
    await modal(page).getByRole('button',{name:'Review latest values',exact:true}).click();await modal(page).getByRole('button',{name:'Use server version',exact:true}).waitFor();assert((await modal(page).boundingBox()).width>=700,'Desktop MF comparison must leave room for both configurations');await page.screenshot({path:join(artifacts,'mf-module-comparison.png'),fullPage:false});
    await page.setViewportSize({width:360,height:800});await noOverflow(page);await modal(page).getByRole('button',{name:'Use server version',exact:true}).click();assert.equal(await modal(page).getByLabel('Name',{exact:true}).inputValue(),'Server module name');
    await modal(page).getByRole('button',{name:'Save',exact:true}).click();await modal(page).waitFor({state:'hidden'});
    const app=await send(context,'federation/applications/configuration-app','PUT',{appId:'configuration-app',name:'Configuration app',enabled:true,ownerServiceKey:null,browser:{shell:'mosaic-default-site-shell-browser',bindings:{'i18n.messages':'configuration-sdk'}},node:null,expectedRevision:0});
    await refreshMf();const appRow=page.getByTestId('mf-app-configuration-app');await appRow.getByRole('button',{name:'Edit',exact:true}).click();await modal(page).getByLabel('Name',{exact:true}).fill('Retained application name');
    const {rowRevision:appRevision,...appFields}=app;
    const changed=await send(context,'federation/applications/configuration-app','PUT',{...appFields,name:'Server application name',expectedRevision:appRevision});
    await modal(page).getByRole('button',{name:'Save',exact:true}).click();
    await check('stale application mapping preserves draft and leaves public bootstrap on the winning configuration',async()=>{
      await modal(page).getByRole('button',{name:'Review latest values',exact:true}).waitFor();assert.equal(await modal(page).getByLabel('Name',{exact:true}).inputValue(),'Retained application name');
      const projection=(await(await fetch(apiOrigin+'/api/public/shell/configuration-app/bootstrap')).json()).data;assert.equal(projection.bindings['i18n.messages'],'configuration-sdk');assert(!JSON.stringify(projection).includes('rowRevision'));
    });
    await modal(page).getByRole('button',{name:'Cancel',exact:true}).click();await refreshMf();
    await row.getByRole('button',{name:'Delete',exact:true}).click();await modal(page).getByRole('button',{name:'Delete',exact:true}).click();await modal(page).getByRole('alert').waitFor();
    await check('MF module reference protection survives the revisioned delete protocol',async()=>assert.equal((await send(context,'federation/modules/configuration-sdk')).key,'configuration-sdk'));
    await modal(page).getByRole('button',{name:'Cancel',exact:true}).click();await appRow.getByRole('button',{name:'Delete',exact:true}).click();
    const {rowRevision:changedRevision,...changedFields}=changed;await send(context,'federation/applications/configuration-app','PUT',{...changedFields,name:'Current before delete',expectedRevision:changedRevision});
    await modal(page).getByRole('button',{name:'Delete',exact:true}).click();await modal(page).getByRole('button',{name:'Review latest values',exact:true}).click();await modal(page).getByRole('button',{name:'Use server version',exact:true}).click();
    await modal(page).getByRole('button',{name:'Delete',exact:true}).click();await modal(page).waitFor({state:'hidden'});
    await check('application deletion uses the explicitly reviewed revision and removes new public bootstrap access',async()=>assert.equal((await fetch(apiOrigin+'/api/public/shell/configuration-app/bootstrap')).status,404));
    await row.getByRole('button',{name:'Delete',exact:true}).click();const {rowRevision:currentRevision,...currentFields}=await send(context,'federation/modules/configuration-sdk');await send(context,'federation/modules/configuration-sdk','PUT',{...currentFields,name:'Changed before delete',expectedRevision:currentRevision});
    await modal(page).getByRole('button',{name:'Delete',exact:true}).click();await modal(page).getByRole('button',{name:'Review latest values',exact:true}).click();await modal(page).getByRole('button',{name:'Use server version',exact:true}).click();await modal(page).getByRole('button',{name:'Delete',exact:true}).click();await modal(page).waitFor({state:'hidden'});
    await check('unreferenced module deletion also rejects stale input until its current revision is reviewed',async()=>assert.equal(await row.count(),0));
    await command({action:'permissions',perms:['platform:document:read','platform:service:read']});await second.goto(origin+'/services');await second.getByRole('tab',{name:'MF & applications',exact:true}).click();
    await check('read-only operators see mappings without write actions and cannot bypass either delete permission',async()=>{
      assert.equal(await second.getByRole('button',{name:'Register MF module',exact:true}).count(),0);
      await send(other,'federation/modules/mosaic-default-site-shell-browser','DELETE',{expectedRevision:1},403);await send(other,'federation/applications/mosaic-default-site','DELETE',{expectedRevision:1},403);
      await send(other,'site/language-impact/preview','POST',{config,expectedRevision:1},403);
    });
    await chooseLanguage(page,'zh-CN');await page.getByRole('tab',{name:'MF 与应用',exact:true}).click();await page.getByRole('status').getByText('配置已删除。',{exact:true}).waitFor();
    await page.getByRole('table').evaluateAll(tables=>tables.forEach(table=>{if(table.parentElement)table.parentElement.scrollLeft=0;}));
    await page.screenshot({path:join(artifacts,'mf-management-mobile-zh.png'),fullPage:true});
  } finally {await other.close();}
}
