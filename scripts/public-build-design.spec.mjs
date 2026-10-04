import { test, expect } from '@playwright/test';

// Selectors confirmed from the running preview on 2026-10-04.
test('brand preview: editing, keyboard cancellation, filters, themes and widths',async({page})=>{
  await page.goto('/design-system-demo');
  await expect(page.getByRole('heading',{name:'让内容开始生长。'})).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await test.step('keyboard focus returns after cancellation',async()=>{
    const trigger=page.getByRole('button',{name:'新建草稿'});
    await trigger.focus();await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
  await test.step('create a draft and filter without changing real content',async()=>{
    await page.getByRole('button',{name:'新建草稿'}).click();
    await page.getByLabel('文章标题',{exact:true}).fill('Very long preview title '+ '内容与身份'.repeat(18));
    await page.getByRole('button',{name:'保存草稿'}).click();
    await expect(page.getByRole('status')).toContainText('预览草稿已添加');
    await page.getByRole('textbox',{name:'搜索内容'}).fill('missing-preview-title');
    await expect(page.getByRole('heading',{name:'没有找到相关内容'})).toBeVisible();
    await page.getByRole('button',{name:'清除搜索'}).click();
    await expect(page.getByText('Very long preview title',{exact:false})).toBeVisible();
  });
  await test.step('themes retain readable text',async()=>{
    for(const mode of ['light','dark']){
      if(mode==='dark')await page.getByRole('button',{name:'切换主题'}).click();
      const ratios=await page.evaluate(()=>{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');
        const rgb=value=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3);};
        const luminance=value=>rgb(value).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
        const css=getComputedStyle(document.documentElement);
        return [['--foreground','--background'],['--muted-foreground','--card'],['--primary-foreground','--primary']].map(([fg,bg])=>{
          const a=luminance(css.getPropertyValue(fg)),b=luminance(css.getPropertyValue(bg));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        });
      });
      for(const ratio of ratios)expect(ratio).toBeGreaterThanOrEqual(4.5);
      console.log(JSON.stringify({theme:mode,textContrastRatios:ratios.map(ratio=>Number(ratio.toFixed(2)))}));
      await page.screenshot({path:'.dev/public-build/design-'+mode+'.png',fullPage:true});
    }
  });
  await test.step('narrow layouts keep controls reachable',async()=>{
    for(const width of [360,768,1440]){
      await page.setViewportSize({width,height:1100});
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
      expect(overflow).toBe(false);
      await expect(page.getByRole('button',{name:'新建草稿'})).toBeVisible();
      const badge=await page.getByText('已发布',{exact:true}).boundingBox();
      expect(badge.height).toBeLessThanOrEqual(32);
      await page.getByRole('button',{name:'新建草稿'}).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('button',{name:'取消',exact:true}).click();
      await page.screenshot({path:'.dev/public-build/design-'+width+'.png',fullPage:true});
    }
  });
});
