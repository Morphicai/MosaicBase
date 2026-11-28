import assert from "node:assert/strict";
import { join } from "node:path";

export async function runBootstrapDefaultsAcceptance({ page, browser, origin, artifacts, check, chooseLanguage, command, password }) {
  await chooseLanguage(page, "en-US");
  await page.goto(origin + "/categories");
  const categoryList = async () => (await (await page.request.get(origin + "/api/categories")).json()).items;
  const row = (name) => page.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
  const dialog = () => page.getByRole("dialog");
  const iconControl = (name) => {
    const popup = page.getByRole("dialog", { name, exact: true });
    return {
      trigger: page.getByRole("button", { name, exact: true }),
      popup,
      grid: popup.getByRole("radiogroup"),
    };
  };

  const categories = await categoryList();
  await check("fresh Setup shows six ordinary categories", async () => {
    assert.deepEqual(categories.map(item => item.code), ["blog", "announcements", "product", "research", "safety", "case-studies"]);
    assert(categories.every(item => !item.isBuiltIn));
    assert.equal(categories.find(item => item.code === "blog").icon, "book-open");
    await row("Blog").waitFor();
    await row("Blog").locator("svg.lucide-book-open").waitFor();
    assert.equal(await page.getByRole("columnheader", { name: "Built-in" }).count(), 0);
    await page.screenshot({ path: join(artifacts, "starter-categories.png") });
  });

  await check("a starter category can be renamed and moved under another category", async () => {
    await row("Customer stories").getByRole("button", { name: "Edit Customer stories" }).click();
    await dialog().getByLabel("Name", { exact: true }).fill("Customer examples");
    await dialog().getByLabel("Identifier", { exact: true }).fill("customer-examples");
    await dialog().getByRole("combobox", { name: "Parent category" }).click();
    await page.getByRole("option", { name: "Product updates", exact: true }).click();
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    const product = (await categoryList()).find(item => item.code === "product");
    assert(product.children.some(row => row.name === "Customer examples" && row.code === "customer-examples"));
  });

  await check("a category can store an icon and clear it back to the first Chinese character", async () => {
    await page.getByRole("button", { name: "New category", exact: true }).click();
    await dialog().getByLabel("Name", { exact: true }).fill("技术笔记");
    await dialog().getByLabel("Identifier", { exact: true }).fill("technical-notes");
    const { trigger, popup, grid } = iconControl("Category icon");
    const editor = page.getByRole("dialog", { name: "New category", exact: true });
    assert.equal(await popup.count(), 0);
    await trigger.click();
    await grid.waitFor();
    assert.equal((await grid.innerText()).trim(), "");
    await page.screenshot({ path: join(artifacts, "category-icon-popover.png") });
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    await editor.waitFor();
    await trigger.and(page.locator(":focus")).waitFor();

    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 780 });
    await trigger.click();
    await grid.waitFor();
    const bounds = await popup.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391, JSON.stringify(bounds));
    await grid.getByRole("radio", { name: "Calendar", exact: true }).click();
    await popup.waitFor({ state: "hidden" });
    await trigger.locator("svg.lucide-calendar-days").waitFor();
    if (desktop) await page.setViewportSize(desktop);
    await dialog().getByRole("button", { name: "Create", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    await row("技术笔记").locator("svg.lucide-calendar-days").waitFor();
    const note = () => categoryList().then(rows => rows.find(item => item.code === "technical-notes"));
    assert.equal((await note()).icon, "calendar-days");

    await row("技术笔记").getByRole("button", { name: "Edit 技术笔记" }).click();
    await trigger.click();
    await grid.getByRole("radio", { name: "Calendar", exact: true, checked: true }).waitFor();
    await page.getByRole("dialog", { name: "Edit category", exact: true }).getByLabel("Name", { exact: true }).click();
    await popup.waitFor({ state: "hidden" });
    await trigger.click();
    await grid.getByRole("radio", { name: "Use first character", exact: true }).click();
    await popup.waitFor({ state: "hidden" });
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    await row("技术笔记").getByText("技", { exact: true }).waitFor();
    assert.equal((await note()).icon, null);
  });

  await check("the article editor reuses the configured category icons", async () => {
    await page.goto(origin + "/articles/editor/new");
    await page.locator("#a-cat").click();
    await page.getByRole("option", { name: "Blog", exact: true }).locator("svg.lucide-book-open").waitFor();
    await page.getByRole("option", { name: "技术笔记", exact: true }).getByText("技", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
  });

  await check("a starter category can be deleted; article and child references stay protected", async () => {
    await page.goto(origin + "/categories");
    const remove = async code => page.request.delete(origin + "/api/categories/" + categories.find(item => item.code === code).id, { headers: { Origin: origin } });
    assert.equal((await remove("blog")).status(), 400);
    assert.equal((await remove("product")).status(), 400);
    await row("Announcements").getByRole("button", { name: "Delete Announcements" }).click();
    await dialog().getByRole("textbox").fill("announcements");
    await dialog().getByRole("button", { name: "Delete", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    assert(!(await categoryList()).some(item => item.code === "announcements"));
  });

  await page.goto(origin + "/roles");
  const readRoles = async () => (await (await page.request.get(origin + "/api/roles")).json()).items;
  const roles = await readRoles();
  const developer = roles.find(item => item.name === "Developer");
  const rolePerms = async (role) => (await (await page.request.get(origin + "/api/roles/" + role.id + "/perms")).json());
  await check("fresh Setup has seven starter roles with concrete job permissions", async () => {
    assert.deepEqual(roles.map(item => item.name).sort(), [
      "Administrator", "Content editor", "Developer", "Growth marketer", "Operations", "Product manager", "Read-only reviewer",
    ]);
    assert.deepEqual((await rolePerms(developer)).sort(), ["platform:deploy:read", "platform:service:read"]);
    assert.equal(new Set(roles.map(role => role.icon)).size, 7);
    assert.equal(developer.icon, "code-xml");
    await row("Developer").waitFor();
    await page.screenshot({ path: join(artifacts, "starter-roles.png") });
  });

  await check("the default Developer role can be renamed and its grants changed in Admin", async () => {
    await row("Developer").getByRole("button", { name: "Edit Developer" }).click();
    await dialog().getByLabel("Name", { exact: true }).fill("App engineer");
    const { trigger, popup, grid } = iconControl("Role icon");
    await trigger.press("Enter");
    const code = grid.getByRole("radio", { name: "Code", exact: true, checked: true });
    await code.and(page.locator(":focus")).waitFor();
    await code.press("ArrowRight");
    const compass = grid.getByRole("radio", { name: "Compass", exact: true });
    await compass.and(page.locator(":focus")).waitFor();
    await compass.press("Space");
    await popup.waitFor({ state: "hidden" });
    await trigger.locator("svg.lucide-compass").waitFor();
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    await row("App engineer").locator("svg.lucide-compass").waitFor();
    assert.equal((await readRoles()).find(item => item.id === developer.id).icon, "compass");
    assert.deepEqual((await rolePerms(developer)).sort(), ["platform:deploy:read", "platform:service:read"]);
    await row("App engineer").getByRole("button", { name: "Permissions", exact: true }).click();
    await dialog().locator("summary").click();
    await dialog().getByRole("list").getByText("platform:deploy:read", { exact: true }).waitFor();
    await dialog().locator("summary").click();
    await dialog().getByRole("checkbox", { name: /platform:content:read/ }).check();
    await dialog().getByRole("button", { name: "Save permissions", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    assert((await rolePerms(developer)).includes("platform:content:read"));
  });

  await check("icon metadata supports create, validation, clearing and role initial fallback", async () => {
    await page.getByRole("button", { name: "New role", exact: true }).click();
    await dialog().getByLabel("Name", { exact: true }).fill("Automation");
    const { trigger, popup, grid } = iconControl("Role icon");
    await trigger.click();
    await grid.getByRole("radio", { name: "Key", exact: true }).click();
    await popup.waitFor({ state: "hidden" });
    await dialog().getByRole("button", { name: "Create", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    await row("Automation").locator("svg.lucide-key-round").waitFor();
    const role = (await readRoles()).find(item => item.name === "Automation");
    assert.equal(role.icon, "key-round");
    const invalid = await page.request.put(origin + "/api/roles/" + role.id, { headers: { Origin: origin }, data: { icon: "/unexpected.svg" } });
    assert.equal(invalid.status(), 400);

    await row("Automation").getByRole("button", { name: "Edit Automation" }).click();
    await trigger.click();
    await grid.getByRole("radio", { name: "Use first character", exact: true }).click();
    await popup.waitFor({ state: "hidden" });
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    await row("Automation").locator('td [aria-hidden="true"]').first().getByText("A", { exact: true }).waitFor();
    assert.equal((await readRoles()).find(item => item.id === role.id).icon, null);
  });

  await check("a read-only role operator can view actual grants without seeing edit controls", async () => {
    const { editorAccount } = await command({ action: "prepare" });
    await command({ action: "permissions", perms: ["platform:role:read"] });
    const context = await browser.newContext();
    try {
      const reader = await context.newPage();
      await reader.goto(origin + "/login");
      await reader.locator('input[name="account"]').fill(editorAccount);
      await reader.locator('input[name="password"]').fill(password);
      await reader.getByRole("button", { name: /^(登录|Sign in)$/ }).click();
      await reader.waitForURL(origin + "/");
      await reader.goto(origin + "/roles");
      await reader.getByRole("row").filter({ has: reader.getByRole("cell", { name: "App engineer", exact: true }) })
        .getByRole("button", { name: /^(权限|Permissions)$/ }).click();
      const view = reader.getByRole("dialog");
      await view.getByRole("list").getByText("platform:content:read", { exact: true }).waitFor();
      assert.equal(await view.getByRole("checkbox").count(), 0);
      assert.equal(await view.getByRole("list").getByRole("listitem").count(), 3);
    } finally {
      await context.close();
    }
  });
}
