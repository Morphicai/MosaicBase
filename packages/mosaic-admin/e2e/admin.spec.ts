import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startHarness, projectRoot } from "./harness.cjs";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../optimus-api/src/shared/testing/credentials";
let harness: Awaited<ReturnType<typeof startHarness>>;
const shots=resolve(projectRoot,"docs/history/public-build/screenshots/mosaic-admin-foundation");
test.beforeAll(async()=>{harness=await startHarness();mkdirSync(shots,{recursive:true});});
test.afterAll(async()=>{await harness?.close();});
/** Accessible selectors confirmed on the live Chromium UI, 2026-10-06. */
async function login(page: Page, account: string) {
  await page.goto(harness.baseURL+"/login");
  const english=await page.locator("html").getAttribute("lang")==="en-US";
  await page.getByLabel(english?"Account":"账号",{exact:true}).fill(account);
  await page.getByLabel(english?"Password":"密码",{exact:true}).fill(TEST_ADMIN_PASSWORD);
  await page.getByRole("img",{name:english?"Verification code":"验证码",exact:true}).waitFor();
  await page.getByLabel(english?"Verification code":"验证码",{exact:true}).fill("1111");
  await page.getByRole("button",{name:english?"Sign in":"登录",exact:true}).click();
  await expect(page).toHaveURL(harness.baseURL+"/");
}
test("fresh SQLite installation, safe sessions, permission workspaces and responsive interaction",async({page,context,browser})=>{
  const errors: string[]=[];page.on("pageerror",error=>errors.push(error.message));
  await test.step("install a fresh instance and refuse reinstallation",async()=>{
    await page.goto(harness.baseURL);await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole("heading",{name:"初始化 Mosaic Base"})).toBeVisible();
    await page.screenshot({path:resolve(shots,"setup-1440.png"),fullPage:true});
    await page.getByLabel("站点名称",{exact:true}).fill("Mosaic Browser Acceptance");
    await page.getByLabel("账号",{exact:true}).fill(TEST_ADMIN_ACCOUNT);
    await page.getByLabel("密码",{exact:true}).fill(TEST_ADMIN_PASSWORD);
    await page.getByLabel("姓名",{exact:true}).fill("验收管理员");
    await page.getByRole("button",{name:"创建站点",exact:true}).click();
    await expect(page).toHaveURL(/\/login$/);
    const repeated=await page.request.post("/api/setup",{headers:{Origin:harness.baseURL},data:{account:"another-admin",password:"fixture-password"}});
    expect(repeated.status()).toBe(409);
    await page.screenshot({path:resolve(shots,"login-1440.png"),fullPage:true});
  });
  await test.step("captcha and password failures preserve the account",async()=>{
    await page.getByRole("img",{name:"验证码",exact:true}).waitFor();
    await page.getByLabel("账号",{exact:true}).fill(TEST_ADMIN_ACCOUNT);
    await page.getByLabel("密码",{exact:true}).fill(TEST_ADMIN_PASSWORD);
    await page.getByLabel("验证码",{exact:true}).fill("2222");
    await page.getByRole("button",{name:"登录",exact:true}).click();
    await expect(page.getByRole("alert").filter({hasText:"验证码"})).toBeVisible();
    await expect(page.getByLabel("账号",{exact:true})).toHaveValue(TEST_ADMIN_ACCOUNT);
    await expect(page.getByLabel("密码",{exact:true})).toHaveValue("");
    await page.getByLabel("密码",{exact:true}).fill("incorrect-password");
    await page.getByLabel("验证码",{exact:true}).fill("1111");
    await page.getByRole("button",{name:"登录",exact:true}).click();
    await expect(page.getByRole("alert").filter({hasText:"账号或密码"})).toBeVisible();
    await expect(page.getByLabel("账号",{exact:true})).toHaveValue(TEST_ADMIN_ACCOUNT);
  });
  await test.step("login credentials remain outside page scripts and response JSON",async()=>{
    await login(page,TEST_ADMIN_ACCOUNT);
    const cookie=(await context.cookies()).find(v=>v.name==="mosaic_admin_session")!;
    expect(cookie.httpOnly).toBe(true);expect(cookie.sameSite).toBe("Lax");
    expect(await page.evaluate(()=>document.cookie)).not.toContain("mosaic_admin_session");
    expect(await page.content()).not.toContain(cookie.value);
    const browserStorage = await page.evaluate(() => ({
      local: { ...localStorage }, session: { ...sessionStorage },
    }));
    expect(JSON.stringify(browserStorage)).not.toContain(cookie.value);
    const profile=await(await page.request.get("/api/me?id=999")).json();
    for(const key of ["password","salt","accessToken","refreshToken"])expect(profile).not.toHaveProperty(key);
    expect(profile.account).toBe(TEST_ADMIN_ACCOUNT);
    await page.screenshot({path:resolve(shots,"workspace-1440.png"),fullPage:true});
  });
  await test.step("render actual Core content, then switch theme and interface language",async()=>{
    const token=(await context.cookies()).find(v=>v.name==="mosaic_admin_session")!.value;
    const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
    let response=await fetch(harness.coreURL+"/category",{method:"POST",headers,body:JSON.stringify({name:"Mosaic 验收分类",code:"mosaic-browser",description:"Acceptance fixture"})});
    expect(response.ok).toBe(true);const category=(await response.json()).data;
    response=await fetch(harness.coreURL+"/article",{method:"POST",headers,body:JSON.stringify({title:"Mosaic 浏览器验收文章",slug:"mosaic-browser-acceptance",content:"<p>Real persisted content.</p>",categoryId:Number(category.id),language:"zh-CN"})});
    expect(response.ok).toBe(true);
    await page.getByRole("link",{name:"查看文章",exact:true}).click();
    await expect(page.getByText("Mosaic 浏览器验收文章",{exact:true})).toBeVisible();
    await page.screenshot({path:resolve(shots,"articles-1440.png"),fullPage:true});
    await page.getByRole("button",{name:"切换主题",exact:true}).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByLabel("界面语言",{exact:true}).selectOption("en-US");
    await expect(page.locator("html")).toHaveAttribute("lang","en-US");
    await expect(page.getByLabel("Content language",{exact:true})).toHaveValue("");
    await expect(page.getByText("Mosaic 浏览器验收文章",{exact:true})).toBeVisible();
    await page.screenshot({path:resolve(shots,"articles-dark-en-1440.png"),fullPage:true});
  });
  await test.step("360/768/1440 widths and keyboard navigation",async()=>{
    for(const width of [768,360,1440]){
      await page.setViewportSize({width,height:1000});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
      if(width<1024){
        const trigger=page.getByRole("button",{name:"Open navigation",exact:true});await trigger.focus();await page.keyboard.press("Enter");
        await expect(page.getByRole("dialog")).toBeVisible();await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toBeHidden();await expect(trigger).toBeFocused();
      }
      await page.screenshot({path:resolve(shots,"articles-dark-en-"+width+".png"),fullPage:true});
    }
  });
  await test.step("an editor's current grants determine navigation and direct API access",async()=>{
    const fixture=await harness.command("prepare") as {editorAccount:string;editorId:string;adminId:string};
    const editorContext=await browser.newContext({viewport:{width:1440,height:1000}});
    const editorPage=await editorContext.newPage();await login(editorPage,fixture.editorAccount);
    await expect(editorPage.getByRole("link",{name:"文章",exact:true})).toBeVisible();
    const cookie=(await editorContext.cookies()).find(v=>v.name==="mosaic_admin_session")!;
    const own=await fetch(harness.coreURL+"/user/me?id="+fixture.adminId,{headers:{Authorization:"Bearer "+cookie.value}});
    expect((await own.json()).data.id).toBe(fixture.editorId);
    expect((await fetch(harness.coreURL+"/user/list",{headers:{Authorization:"Bearer "+cookie.value}})).status).toBe(403);
    expect((await fetch(harness.coreURL+"/article",{method:"POST",headers:{Authorization:"Bearer "+cookie.value,"Content-Type":"application/json"},body:"{}"})).status).toBe(403);
    await harness.command("permissions",{perms:[]});await editorPage.reload();
    await expect(editorPage.getByRole("link",{name:"文章",exact:true})).toHaveCount(0);
    expect((await editorPage.request.get(harness.baseURL+"/api/articles")).status()).toBe(403);
    await editorPage.goto(harness.baseURL+"/articles");
    await expect(editorPage.getByRole("heading",{name:"你没有访问此工作区的权限"})).toBeVisible();
    await page.screenshot({path:resolve(shots,"workspace-administrator.png"),fullPage:true});
    await editorPage.screenshot({path:resolve(shots,"editor-forbidden.png"),fullPage:true});
    await harness.command("disable");
    expect((await editorPage.request.get(harness.baseURL+"/api/me")).status()).toBe(401);
    await editorPage.goto(harness.baseURL);await expect(editorPage).toHaveURL(/\/login$/);
    await editorContext.close();
  });
  await test.step("expired sessions and platform faults have distinct outcomes",async()=>{
    const expired=await harness.command("expired-token") as {token:string};
    await context.addCookies([{name:"mosaic_admin_session",value:expired.token,url:harness.baseURL,httpOnly:true,sameSite:"Lax"}]);
    await page.goto(harness.baseURL);await expect(page).toHaveURL(/\/login$/);
    await login(page,TEST_ADMIN_ACCOUNT);
    await harness.command("status-fault",{enabled:true});await page.goto(harness.baseURL);
    await expect(page.getByRole("heading",{name:"The platform is temporarily unavailable"})).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    await page.screenshot({path:resolve(shots,"platform-unavailable.png"),fullPage:true});
    await harness.command("status-fault",{enabled:false});
    await page.getByRole("link",{name:"Try again",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Your workspace is ready"})).toBeVisible();
  });
  await test.step("logout removes the session and protected reads are refused",async()=>{
    await page.getByRole("button",{name:"Sign out",exact:true}).click();await expect(page).toHaveURL(/\/login$/);
    expect((await page.request.get("/api/me")).status()).toBe(401);
    expect((await context.cookies()).some(v=>v.name==="mosaic_admin_session")).toBe(false);
    expect(errors).toEqual([]);
  });
});
