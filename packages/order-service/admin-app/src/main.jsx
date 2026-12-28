import { ContentPresentation } from "../../../content-ui/src/presentation";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@mosaic-admin/ui/dialog-view";
import { Tabs, TabsList, TabsTrigger } from "@mosaic-admin/ui/tabs";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@mosaic-admin/ui/button";
import { Input } from "@mosaic-admin/ui/input";
import { Badge } from "@mosaic-admin/ui/badge";
import { TableCell, TableRow } from "@mosaic-admin/ui/table";
import { Choice, Failure, Field, LoadingRows, panel, Records } from "./workspace-ui";
import { matches } from "@mosaic-base/permission";
import { Connections, ProductChannels } from "./channels";
import { Orders } from "./orders";
import { StorefrontSetup } from "./storefront-setup";
import { CategoryForm, ProductFields, categoryPayload } from "./catalog-fields";
import "./style.css";

function useEmbed(enabled) {
  const [state, setState] = useState({ context: null, error: "" });
  useEffect(() => {
    if (!enabled) return;
    const sdk = window.MosaicAdminEmbed;
    if (!sdk) { setState({ context: null, error: "Admin embed SDK unavailable" }); return; }
    const stopToken = sdk.onTokenRefresh(token => setState(prev => ({ ...prev, context: prev.context ? { ...prev.context, token, perms: sdk.getContext()?.perms ?? prev.context.perms } : null })));
    const stopContext = sdk.onContextChange(context => setState(prev => ({ ...prev, context: prev.context ? { ...prev.context, ...context } : null })));
    let active = true;
    sdk.init({ baseOrigin: new URL(document.baseURI).origin, timeoutMs: 10000 }).then(
      context => { if (active) setState({ context, error: "" }); },
      error => { if (active) setState({ context: null, error: error.message }); },
    );
    return () => { active = false; stopToken(); stopContext(); };
  }, [enabled]);
  return state;
}

async function requestIframe(path, token, method = "GET", body) {
  const headers = { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) };
  const response = await fetch(new URL(`v1/${path}`, document.baseURI), { method, headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  if (response.status === 401 && method === "GET") {
    const renewed = await window.MosaicAdminEmbed.requestToken();
    return fetchResult(await fetch(new URL(`v1/${path}`, document.baseURI), { headers: { Authorization: `Bearer ${renewed}` } }));
  }
  return fetchResult(response);
}

export async function fetchResult(response) {
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.code !== 200) {
    const error = new Error(result?.msg || `HTTP ${response.status}`);
    error.details = result?.data;
    error.status = response.status;
    throw error;
  }
  return result.data;
}

const draft = { purchaseType: "one_time" };

function ProductPreview({ item, api, locales, money, t, canWrite, busy, publish, close }) {
  const [locale, setLocale] = useState(locales[0] || "");
  const [product, setProduct] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setProduct(null);
    setError("");
    const search = locale ? "?" + new URLSearchParams({ locale }) : "";
    api(`products/${encodeURIComponent(item.productCode)}/preview${search}`).then(
      value => { if (active) setProduct(value); },
      reason => { if (active) setError(reason.message); },
    );
    return () => { active = false; };
  }, [api, item.productCode, locale]);
  return <section className={panel + " grid gap-3"} aria-label={t("买家预览", "Buyer preview")}>
    <h2 className="text-lg font-semibold">{t("买家预览", "Buyer preview")}</h2>
    {locales.length > 1 && <Field label={t("预览语言", "Preview language")}>
      <Choice value={locale} onValueChange={setLocale} options={locales.map(value => ({ value, label: value }))} />
    </Field>}
    <Failure {...{ error, t }} />
    {!product && !error && <LoadingRows label={t("正在读取预览", "Loading preview")} />}
    {product && <>
      <h3 className="font-semibold" lang={product.locale}>{product.name}</h3>
      {product.description && <p lang={product.locale}>{product.description}</p>}
      <dl className="grid gap-2">
        {Object.entries({ ...product.presentation?.data, ...product.presentation?.rich }).map(([key, value]) => <div key={key}>
          <dt>{product.presentation.labels?.[key] ?? key}</dt>
          <dd lang={product.presentation.fieldLocales?.[key]}>
            <ContentPresentation value={value} yes={t("是", "Yes")} no={t("否", "No")} />
          </dd>
        </div>)}
      </dl>
      {product.channels.length ? <ul className="grid gap-2" aria-label={t("可用销售方案", "Available sales plans")}>
        {product.channels.map(channel => <li key={`${channel.bindingId}:${channel.priceOptionId}`}>
          {[channel.label || channel.mode,
            channel.price || channel.displayPrice ? money(channel.price ?? channel.displayPrice) : t("结账时确认价格", "Price confirmed at checkout"),
            channel.billingInterval].filter(Boolean).join(" · ")}
        </li>)}
      </ul> : <p>{t("暂无可用销售方案", "No available sales plans")}</p>}
    </>}
    <div className="actions">
      {canWrite && product && product.status !== "archived" && <Button type="button"
        disabled={busy || !product?.channels.length} onClick={() => publish(product)}>
        {product.status === "active" ? t("发布更新", "Publish update") : t("确认上架", "Confirm publication")}
      </Button>}
      <Button type="button" variant="outline" onClick={close}>{t("返回商品列表", "Back to products")}</Button>
    </div>
  </section>;
}

function CatalogDialog({ title, close, busy, t, error, overlayRoot, children, compact = false }) {
  const opener = useRef(typeof document === "undefined" ? null : document.activeElement);
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent container={overlayRoot} className={compact ? "pointer-events-auto max-h-[85dvh] overflow-auto" : "pointer-events-auto max-h-[85dvh] w-[min(94vw,56rem)] overflow-auto"} aria-describedby={undefined}
      closeLabel={t("关闭", "Close")} closeDisabled={busy}
      onOpenAutoFocus={event => {
        const field = event.currentTarget.querySelector('[aria-invalid="true"]');
        if (!field) return;
        event.preventDefault();
        field.focus();
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (!document.activeElement?.closest('[role="dialog"][data-state="open"]')) opener.current?.focus();
      }}>
      <DialogTitle>{title}</DialogTitle>
      <Failure {...{ error, t }} />
      {children}
    </DialogContent>
  </Dialog>;
}

function Products({ api, canWrite, canManageTypes, money, t, locales, overlayRoot, route }) {
  const [items, setItems] = useState(null);
  const [editing, setEditing] = useState(null);
  const [channels, setChannels] = useState(null);
  const [groups, setGroups] = useState([]);
  const [retryCatalog, setRetryCatalog] = useState(0);
  const [editingGroup, setEditingGroup] = useState(null);
  const [types, setTypes] = useState([]);
  const [editingType, setEditingType] = useState(null);
  const [typePreview, setTypePreview] = useState(null);
  const productForm = useRef(null);
  const [categories, setCategories] = useState([]);
  const [editingCategory, setEditingCategory] = useState(null);
  const [localCategoryFilter, setLocalCategoryFilter] = useState("");
  const categoryFilter = route ? route.params.get("category") || "" : localCategoryFilter;
  const setCategoryFilter = value => route ? route.updateSearch({ category: value }, { replace: true }) : setLocalCategoryFilter(value);
  const [localStatusFilter, setLocalStatusFilter] = useState("");
  const statusFilter = route ? route.params.get("productStatus") || "" : localStatusFilter;
  const setStatusFilter = value => route ? route.updateSearch({ productStatus: value }, { replace: true }) : setLocalStatusFilter(value);
  const [categoryConflict, setCategoryConflict] = useState(null);
  const [preview, setPreview] = useState(null);
  const [fieldError, setFieldError] = useState(null);
  const [localCatalogTab, setLocalCatalogTab] = useState("products");
  const requestedTab = route ? route.params.get("productTab") : localCatalogTab;
  const catalogTab = ["categories", "groups", "types"].includes(requestedTab) ? requestedTab : "products";
  const setCatalogTab = value => route ? route.updateSearch({ productTab: value === "products" ? null : value }, { replace: true }) : setLocalCatalogTab(value);
  const showCategoryProducts = key => {
    if (route) route.updateSearch({ category: key, productTab: null }, { replace: true });
    else { setLocalCategoryFilter(key); setLocalCatalogTab("products"); }
  };
  const category = editing?.category;
  const type = types.find(item => item.typeKey === editing?.typeKey);
  const schema = type ?? category;
  const loadTypes = async () => setTypes((await api("product-types")).items);
  const loadCategories = async () => setCategories((await api("product-categories")).items);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "products";
  const statuses = { active: t("已上架", "Published"), inactive: t("已下架", "Unpublished"),
    draft: t("草稿", "Draft"), archived: t("已归档", "Archived") };
  const filtered = items?.filter(item => (!categoryFilter || item.categoryKey === categoryFilter) &&
    (!statusFilter || item.status === statusFilter));
  const purchaseType = { one_time: t("一次性", "One time"), subscription: t("订阅", "Subscription") };
  const load = async () => setItems((await api(path)).items);

  useEffect(() => {
    let active = true;
    setError("");
    Promise.all([api(path), api("subscription-groups"), api("product-categories"), api("product-types")]).then(([result, groupList, categoryList, typeList]) => {
      if (active) { setItems(result.items); setGroups(groupList.items); setCategories(categoryList.items); setTypes(typeList.items); }
    }, error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [api, retryCatalog]);

  const act = async (action, handleError) => {
    setBusy(true);
    setError("");
    setCategoryConflict(null);
    try { await action(); }
    catch (error) {
      if (!handleError?.(error)) setError(error.message);
      if (error.details?.categoryKey && error.details.productCodes?.length) setCategoryConflict(error.details);
      if (error.status === 409) await Promise.allSettled([load(), loadCategories(), loadTypes()]);
    }
    finally { setBusy(false); }
  };
  const locateFieldError = (error, schema) => {
    const { field, locale } = error.details ?? {};
    const definition = schema?.fields.find(candidate => candidate.key === field);
    if (!definition || (definition.localized ? !locales.includes(locale) : Boolean(locale))) return false;
    setFieldError({ field, locale, message: error.message });
    return true;
  };
  const closeProductEditor = () => {
    setEditing(null);
    setFieldError(null);
    setError("");
  };
  const previewType = typeKey => {
    const next = types.find(item => item.typeKey === typeKey);
    if (!next || next.typeKey === type?.typeKey) return;
    const fieldValues = Object.fromEntries([...new FormData(productForm.current)].filter(([, value]) => value.trim()));
    const { presentation } = categoryPayload(schema, fieldValues);
    const oldFields = new Map((schema?.fields ?? []).map(field => [field.key, field]));
    const nextFields = new Map(next.fields.map(field => [field.key, field]));
    const keys = [...new Set([presentation?.shared, ...Object.values(presentation?.localized ?? {})]
      .flatMap(values => Object.keys(values ?? {})))];
    const blocked = keys.filter(key => {
      const before = oldFields.get(key);
      const after = nextFields.get(key);
      return !after || before.type !== after.type || before.localized !== after.localized || (!before.public && after.public);
    });
    setTypePreview({ product: editing, next, keys, blocked, presentation });
  };
  const update = async (item, input) => {
    await api(`${path}/${encodeURIComponent(item.productCode)}`, "PATCH", { ...input, expectedVersion: item.version });
    await load();
  };
  return <div className="app grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
    <Failure {...{ error, t }} retry={items ? undefined : () => setRetryCatalog(count => count + 1)} />
    {categoryConflict && <section className={panel} aria-label={t("受影响商品", "Affected products")}>
      <p className="break-words">{categoryConflict.productCodes.join("、")}</p>
      <Button type="button" variant="outline" onClick={() => {
        showCategoryProducts(categoryConflict.categoryKey);
        setStatusFilter("");
        setEditingCategory(null);
        setCategoryConflict(null);
        setError("");
      }}>{t("查看引用商品", "View linked products")}</Button>
    </section>}
    {preview && <CatalogDialog title={t("买家预览", "Buyer preview")} close={() => setPreview(null)} {...{ busy, t, error, overlayRoot }}><ProductPreview key={preview.productCode} item={preview} {...{ api, locales, money, t, busy, canWrite }}
      close={() => { setPreview(null); setError(""); }} publish={item => act(async () => {
        await update(item, { status: "active", expectedSalesPlanRevision: item.salesPlanRevision,
          ...(item.categoryRevision && { categoryRevision: item.categoryRevision }),
          ...(item.typeRevision && { typeRevision: item.typeRevision }) });
        setPreview(null);
      }, error => {
        const category = categories.find(candidate => candidate.categoryKey === preview.categoryKey);
        const type = types.find(candidate => candidate.typeKey === preview.typeKey);
        if (!locateFieldError(error, type ?? category)) return false;
        setPreview(null);
        setEditing({ ...preview, category });
        return true;
      })} /></CatalogDialog>}
    {channels && <CatalogDialog title={t("销售渠道", "Sales channels")} close={() => setChannels(null)} {...{ busy, t, error, overlayRoot }}><ProductChannels key={channels.productCode} item={channels} {...{ api, canWrite, money, t }}
      close={() => act(async () => { await load(); setChannels(null); })} /></CatalogDialog>}
    {editing && <CatalogDialog title={editing.productCode ? t("编辑商品", "Edit product") : t("新建商品", "New product")} close={closeProductEditor} {...{ busy, t, error, overlayRoot }}><form ref={productForm} className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        setFieldError(null);
        const values = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, value]) => value.trim()));
        act(async () => {
          const translations = Object.fromEntries(locales.flatMap(locale => {
            const name = values[`name:${locale}`];
            const description = values[`description:${locale}`];
            delete values[`name:${locale}`];
            delete values[`description:${locale}`];
            return name ? [[locale, { name, ...(description && { description }) }]] : [];
          }));
          const categoryFields = type
            ? { categoryKey: editing.categoryKey ?? null, typeKey: type.typeKey,
                typeRevision: type.revision, presentation: categoryPayload(type, values).presentation }
            : categoryPayload(category, values);
          const group = editing.purchaseType === "subscription" ? { subscriptionGroup: editing.subscriptionGroup || null } : {};
          if (editing.productCode) await update(editing, { ...values, translations, ...group, ...categoryFields });
          else {
            const { purchaseType } = editing;
            const input = { ...values, translations, purchaseType, ...group, ...categoryFields };
            setChannels(await api(path, "POST", input));
            await load();
          }
          closeProductEditor();
        }, error => locateFieldError(error, schema));
      }}>
        <Field label={t("商品代码", "Product code")}>
          <Input name="productCode" defaultValue={editing.productCode} disabled={Boolean(editing.productCode)} required />
        </Field>
        <Field label={t("商品名称", "Product name")}><Input name="name" defaultValue={editing.name} required /></Field>
        {locales.map(locale => <div key={locale} className="grid gap-2 sm:grid-cols-2">
          <Field label={`${t("译名", "Translated name")} (${locale})`}>
            <Input name={`name:${locale}`} defaultValue={editing.translations?.[locale]?.name} maxLength={160} />
          </Field>
          <Field label={`${t("说明", "Description")} (${locale})`}>
            <Input name={`description:${locale}`} defaultValue={editing.translations?.[locale]?.description} maxLength={1000} />
          </Field>
        </div>)}
        <Field label={t("商品分类", "Product category")}>
          <Choice value={editing.categoryKey ? "category:" + editing.categoryKey : "none"}
            onValueChange={value => {
              const next = categories.find(item => "category:" + item.categoryKey === value);
              setFieldError(null);
              setEditing({ ...editing, category: next, categoryKey: next?.categoryKey ?? null,
                typeKey: editing.productCode || editing.typeChosen ? editing.typeKey : next?.defaultTypeKey ?? (next?.fields.length ? undefined : "general"),
                presentation: editing.typeKey ? editing.presentation : null });
            }}
            options={[{ value: "none", label: t("未分类", "Uncategorized") }, ...categories.map(item =>
              ({ value: "category:" + item.categoryKey, label: item.name }))]} />
        </Field>
        <Field label={t("商品类型", "Product type")}>
          <Choice value={editing.typeKey ?? "legacy"} onValueChange={previewType}
            options={[...(!editing.typeKey ? [{value: "legacy", label: t("原分类字段", "Legacy category fields")}] : []),
              ...types.map(item => ({ value: item.typeKey, label: item.name }))]} />
        </Field>
        {typePreview?.product === editing && <section className={panel}>
          <p>{t("目标类型", "Target type")} · {typePreview.next.name}</p>
          <p>{t("保留字段", "Preserved fields")} · {typePreview.keys.filter(key => !typePreview.blocked.includes(key)).join(", ") || "—"}</p>
          {typePreview.blocked.length > 0 && <p role="alert">{t("以下字段不兼容", "Incompatible fields")} · {typePreview.blocked.join(", ")}</p>}
          <div className="actions">
            <Button type="button" disabled={typePreview.blocked.length > 0} onClick={() => {
              setEditing({ ...editing, typeChosen: true, typeKey: typePreview.next.typeKey, presentation: typePreview.presentation });
              setFieldError(null);
              setTypePreview(null);
            }}>{t("应用类型", "Apply type")}</Button>
            <Button type="button" variant="outline" onClick={() => setTypePreview(null)}>{t("取消", "Cancel")}</Button>
          </div>
        </section>}
        {schema && <ProductFields key={type?.typeKey ?? category.categoryKey} {...{ api, locales, t, fieldError }} category={schema} presentation={editing.presentation} />}
        {editing.productCode ? <p>{t("购买类型", "Purchase type")} · {purchaseType[editing.purchaseType]}</p> :
          <Field label={t("购买类型", "Purchase type")}>
            <Choice value={editing.purchaseType} onValueChange={value => setEditing({ ...editing, purchaseType: value })}
              options={Object.entries(purchaseType).map(([value, label]) => ({ value, label }))} />
          </Field>}
        {editing.purchaseType === "subscription" && <Field label={t("订阅组", "Subscription group")}
          help={t("先在商品目录创建组。同一买家在组内只能有一个有效订阅。", "Create a group in the catalog first. A buyer can have one effective subscription per group.")}>
          <Choice value={editing.subscriptionGroup || "__none"} onValueChange={value =>
            setEditing({ ...editing, subscriptionGroup: value === "__none" ? null : value })}
            options={[{ value: "__none", label: t("未分组", "No group") }, ...groups.map(group =>
              ({ value: group.subscriptionGroup, label: group.name }))]} />
        </Field>}
        <div className="actions">
          <Button type="submit" disabled={busy}>{editing.productCode ? t("保存", "Save") : t("保存并配置渠道", "Save and configure channels")}</Button>
          <Button type="button" variant="outline" onClick={closeProductEditor}>{t("取消", "Cancel")}</Button>
        </div>
      </form></CatalogDialog>}
        <div className="page-header">
          <h1 className="text-2xl font-semibold tracking-tight">{t("商品目录", "Product catalog")}</h1>
          {canWrite && catalogTab === "categories" && <Button onClick={() => setEditingCategory({})}>{t("新建分类", "New category")}</Button>}
          {canWrite && catalogTab === "groups" && <Button onClick={() => setEditingGroup({})}>{t("新建订阅组", "New subscription group")}</Button>}
          {canWrite && catalogTab === "products" && <Button onClick={() => setEditing({ ...draft, typeKey: "general" })}>{t("新建商品", "New product")}</Button>}
        </div>
        <Tabs value={catalogTab} onValueChange={setCatalogTab}>
          <TabsList aria-label={t("商品目录", "Product catalog")}>
            <TabsTrigger value="products">{t("商品", "Products")}</TabsTrigger>
            <TabsTrigger value="types">{t("商品类型", "Product types")}</TabsTrigger>
            <TabsTrigger value="categories">{t("分类", "Categories")}</TabsTrigger>
            <TabsTrigger value="groups">{t("订阅组", "Subscription groups")}</TabsTrigger>
          </TabsList>
        </Tabs>
        {catalogTab === "types" && <section className={panel}>
          {canManageTypes && <Button onClick={() => setEditingType({})}>{t("新建类型", "New type")}</Button>}
          {types.map(item => <div key={item.typeKey} className="flex items-center gap-2 py-2">
            <span>{item.name}</span>
            {canManageTypes && <>
              {item.typeKey !== "general" && <Button variant="outline" onClick={() => setEditingType(item)}>{t("编辑", "Edit")}</Button>}
              <Button variant="outline" onClick={() => setEditingType({ fields: item.fields, subscriptions: item.subscriptions, defaultDeliveryService: item.defaultDeliveryService })}>{t("复制", "Copy")}</Button>
            </>}
          </div>)}
        </section>}
        {editingType && <CatalogDialog title={t("商品类型", "Product type")} close={() => setEditingType(null)} {...{ busy, t, error, overlayRoot }}>
          <CategoryForm typeMode category={{ ...editingType, categoryKey: editingType.typeKey }} {...{ t, busy }}
            close={() => setEditingType(null)} save={(key, { sortOrder, ...input }) => act(async () => {
              await api("product-types/" + encodeURIComponent(key), "PUT", input);
              await loadTypes();
              setEditingType(null);
            })} />
        </CatalogDialog>}
        {editingCategory && <CatalogDialog title={editingCategory.categoryKey ? t("编辑分类", "Edit category") : t("新建分类", "New category")} close={() => setEditingCategory(null)} {...{ busy, t, error, overlayRoot }}><CategoryForm key={editingCategory.categoryKey ?? "new"} category={editingCategory} {...{ t, busy, types }}
          close={() => setEditingCategory(null)} save={(key, input) => act(async () => {
            await api("product-categories/" + encodeURIComponent(key), "PUT", input);
            await loadCategories();
            setEditingCategory(null);
          })} /></CatalogDialog>}
        {catalogTab === "categories" && (items ? (categories.length ? <section className={panel}>
          <Records title={t("分类列表", "Category list")} labels={[t("分类名称", "Category name"), t("分类标识", "Category key"), t("操作", "Actions")]}>
            {categories.map(item => <TableRow key={item.categoryKey}>
              <TableCell>{item.name}</TableCell><TableCell>{item.categoryKey}</TableCell>
              <TableCell><div className="actions">
                <Button variant="link" onClick={() => { showCategoryProducts(item.categoryKey); }}>{t("查看商品", "View products")}</Button>
                {canWrite && <>
                  <Button variant="link" onClick={() => setEditingCategory(item)}>{t("编辑分类", "Edit category")}</Button>
                  <Button variant="link" disabled={busy} onClick={() => act(async () => {
                    await api(`product-categories/${encodeURIComponent(item.categoryKey)}?expectedRevision=${item.revision}`, "DELETE");
                    if (categoryFilter === item.categoryKey) setCategoryFilter("");
                    await loadCategories();
                  })}>{t("删除空分类", "Delete empty category")}</Button>
                </>}
              </div></TableCell>
            </TableRow>)}
          </Records>
        </section> : <p className={panel}>{t("还没有商品分类", "No product categories yet")}</p>) : !error && <LoadingRows label={t("正在读取分类", "Loading categories")} />)}
        {editingGroup && <CatalogDialog compact title={editingGroup.subscriptionGroup ? t("编辑订阅组", "Edit subscription group") : t("新建订阅组", "New subscription group")} close={() => setEditingGroup(null)} {...{ busy, t, error, overlayRoot }}><form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const key = values.get("groupKey");
          act(async () => {
            await api("subscription-groups/" + encodeURIComponent(key), "PUT", { name: values.get("name") });
            setGroups((await api("subscription-groups")).items);
            setEditingGroup(null);
          });
        }}>
          <Field label={t("组标识", "Group key")}><Input name="groupKey" required pattern="[a-z][a-z0-9-]{0,59}"
            defaultValue={editingGroup.subscriptionGroup} readOnly={!!editingGroup.subscriptionGroup} /></Field>
          <Field label={t("组名称", "Group name")}><Input name="name" required maxLength={160} defaultValue={editingGroup.name} /></Field>
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setEditingGroup(null)}>{t("取消", "Cancel")}</Button>
            <Button disabled={busy}>{t("保存", "Save")}</Button></DialogFooter>
        </form></CatalogDialog>}
        {catalogTab === "groups" && (items ? (groups.length ? <section className={panel}>
          <Records title={t("订阅组列表", "Subscription groups")} labels={[t("组名称", "Group name"), t("组标识", "Group key"), ...(canWrite ? [t("操作", "Actions")] : [])]}>
            {groups.map(group => <TableRow key={group.subscriptionGroup}>
              <TableCell>{group.name}</TableCell><TableCell>{group.subscriptionGroup}</TableCell>
              {canWrite && <TableCell><Button variant="link" onClick={() => setEditingGroup(group)}>{t("编辑", "Edit")}</Button></TableCell>}
            </TableRow>)}
          </Records>
        </section> : <p className={panel}>{t("还没有订阅组", "No subscription groups yet")}</p>) : !error && <LoadingRows label={t("正在读取订阅组", "Loading subscription groups")} />)}
        {catalogTab === "products" && <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("按分类筛选", "Filter by category")}>
            <Choice value={categoryFilter ? "category:" + categoryFilter : "all"}
              onValueChange={value => setCategoryFilter(value === "all" ? "" : value.slice(9))}
              options={[{ value: "all", label: t("全部分类", "All categories") }, ...categories.map(item =>
                ({ value: "category:" + item.categoryKey, label: item.name }))]} />
          </Field>
          <Field label={t("按状态筛选", "Filter by status")}>
            <Choice value={statusFilter || "all"} onValueChange={value => setStatusFilter(value === "all" ? "" : value)}
              options={[{ value: "all", label: t("全部状态", "All statuses") },
                ...Object.entries(statuses).map(([value, label]) => ({ value, label }))]} />
          </Field>
        </div>}
        {catalogTab === "products" && (filtered ? (filtered.length ? <section className={panel}>
          <Records title={t("商品列表", "Product list")} labels={[t("商品代码", "Product code"), t("名称", "Name"),
            t("购买类型", "Purchase type"), t("商品分类", "Product category"), t("订阅组", "Subscription group"), t("启用渠道", "Enabled channels"), t("交付", "Delivery"),
            t("状态", "Status"), t("版本", "Version"), t("操作", "Actions")]}>
            {filtered.map(item => <TableRow key={item.productCode}>
              <TableCell>{item.productCode}</TableCell><TableCell>{item.name}</TableCell>
              <TableCell>{purchaseType[item.purchaseType]}</TableCell>
              <TableCell>{categories.find(category => category.categoryKey === item.categoryKey)?.name || "—"}</TableCell>
              <TableCell>{groups.find(group => group.subscriptionGroup === item.subscriptionGroup)?.name || "—"}</TableCell>
              <TableCell>{item.channels.length}</TableCell>
              <TableCell>{item.businessDelivery === "configured" ? t("已配置业务交接", "Business handoff configured") : t("默认交易", "Default checkout")}</TableCell>
              <TableCell><Badge variant="outline">{statuses[item.status]}</Badge></TableCell>
              <TableCell>{item.version}</TableCell><TableCell><div className="actions">
                <Button variant="link" onClick={() => setChannels(item)}>{t("渠道", "Channels")}</Button>
                <Button variant="link" onClick={() => setPreview(item)}>{t("预览", "Preview")}</Button>
                {canWrite && <><Button variant="link" onClick={() => setEditing({ ...item, category: categories.find(category => category.categoryKey === item.categoryKey) })}>{t("编辑", "Edit")}</Button>
                  {item.status !== "archived" && <Button variant="link" disabled={busy} onClick={() => item.status === "active" ? act(() => update(item, { status: "inactive" })) : setPreview(item)}>
                    {item.status === "active" ? t("下架", "Unpublish") : t("上架", "Publish")}
                  </Button>}
                  {["inactive", "draft"].includes(item.status) && <Button variant="link" disabled={busy}
                    onClick={() => act(() => update(item, { status: "archived" }))}>{t("归档", "Archive")}</Button>}</>}
              </div></TableCell>
            </TableRow>)}
          </Records>
        </section> : <p>{categoryFilter || statusFilter ? t("没有符合筛选条件的商品", "No products match these filters") : t("还没有商品", "No products yet")}</p>) : !error && <LoadingRows label={t("正在读取商品", "Loading products")} />)}
  </div>;
}

const settingsFields = [
  ["appKey", "App 标识", "App key"], ["applicationKey", "Mosaic App", "Mosaic App"],
  ["realmKey", "买家 Realm", "Buyer Realm"], ["publicOrigin", "门户来源", "Portal origin"],
  ["shopScope", "店铺 Scope", "Shop scope"], ["shopPath", "店铺路径", "Shop path"],
  ["checkoutPath", "收银台路径", "Checkout path"], ["checkoutReturnPath", "主站回单路径", "Main site order path"],
  ["adminIds", "运营人员 ID", "Operator IDs"], ["serviceKeys", "业务服务", "Business services"],
  ["locales", "支持的语言", "Supported languages"], ["defaultLocale", "默认语言", "Default language"],
  ["currencies", "可售币种", "Sales currencies"], ["defaultCurrency", "默认币种", "Default currency"],
];
const settingsArrays = ["adminIds", "serviceKeys", "locales", "currencies"];
const optionalRoutes = ["shopScope", "shopPath", "checkoutPath", "checkoutReturnPath"];

function AppSettings({ request, token, t, onChange, nativeWorkspace }) {
  const [setupOptions, setSetupOptions] = useState(null);
  const [setupStatus, setSetupStatus] = useState(nativeWorkspace ? "loading" : "unavailable");
  const [setupReload, setSetupReload] = useState(0);
  const [setup, setSetup] = useState(null);
  const [items, setItems] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => {
    setError("");
    return request("app-settings", token).then(result => setItems(result.items), reason => setError(reason.message));
  };
  useEffect(() => { void load(); }, [token]);
  useEffect(() => {
    if (!nativeWorkspace) return;
    let active = true;
    setSetupStatus("loading");
    request("storefront-setup", token).then(options => {
      if (!active) return;
      setSetupOptions(options);
      setSetupStatus("ready");
    }, reason => {
      if (!active) return;
      setSetupOptions(null);
      setSetupStatus([403, 404].includes(reason.status) ? "unavailable" : "failed");
    });
    return () => { active = false; };
  }, [nativeWorkspace, request, token, setupReload]);
  return <div className="app grid gap-3">
    <Failure {...{ error, t }} retry={items ? undefined : load} />
    {setupStatus === "failed" && <Failure error={t("暂时无法读取入口开通选项", "Setup options could not be loaded")}
      t={t} retry={() => setSetupReload(value => value + 1)} />}
    {editing ? <form className={panel + " grid gap-3 sm:grid-cols-2"} onSubmit={async event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      const appKey = data.appKey;
      delete data.appKey;
      for (const key of settingsArrays) data[key] = data[key].split(",").map(value => value.trim()).filter(Boolean);
      for (const key of optionalRoutes) data[key] = data[key].trim() || null;
      if (!!data.shopPath !== !!data.shopScope || (data.checkoutReturnPath && !data.checkoutPath)) {
        setError(t("店铺路径和 Scope 须同时填写或留空；主站回单路径需要已开通收银台。", "Provide both storefront path and scope or leave both blank. A main site order path requires checkout."));
        return;
      }
      data.expectedRevision = editing.revision ?? 0;
      data.salesEnabled = data.salesEnabled === "on";
      data.legacyOneTimeEnabled = data.legacyOneTimeEnabled === "on";
      setBusy(true);
      setError("");
      try {
        await request(`app-settings/${encodeURIComponent(appKey)}`, token, "PUT", data);
        setEditing(null);
        await load();
        onChange();
      } catch (reason) { setError(reason.message); }
      finally { setBusy(false); }
    }}>
      {settingsFields.map(([key, zh, en]) => <Field key={key} label={t(zh, en)} help={settingsArrays.includes(key) ? t("用逗号分隔", "Comma-separated") :
        key === "checkoutReturnPath" ? t("可选，例如 /billing/orders/{orderNo}", "Optional, e.g. /billing/orders/{orderNo}") : undefined}>
        <Input name={key} defaultValue={Array.isArray(editing[key]) ? editing[key].join(", ") : editing[key] ?? ""}
          readOnly={key === "appKey" && !!editing.appKey} required={!(optionalRoutes.includes(key) || ["adminIds", "serviceKeys"].includes(key) ||
            key === "currencies" && editing.currencies?.length === 0)} />
      </Field>)}
      <label><input name="salesEnabled" type="checkbox" defaultChecked={editing.salesEnabled ?? true} /> {t("允许新交易", "Enable new sales")}</label>
      <label><input name="legacyOneTimeEnabled" type="checkbox" defaultChecked={editing.legacyOneTimeEnabled ?? true} /> {t("兼容旧版一次性结账入口", "Allow legacy one-time checkout endpoints")}</label>
      <div className="actions"><Button disabled={busy}>{t("保存", "Save")}</Button>
        <Button type="button" variant="outline" onClick={() => setEditing(null)}>{t("取消", "Cancel")}</Button></div>
    </form> : <>
      <div className="actions">
        <Button disabled={setupStatus === "loading"} onClick={() => setupOptions ? setSetup({ item: null }) :
          setEditing({ locales: ["en", "zh-CN"], defaultLocale: "en", currencies: ["USD"], defaultCurrency: "USD" })}>
          {t("开通应用", "Enable application")}
        </Button>
        {setupOptions && <Button variant="outline" onClick={() => setSetup({ item: null, tradingOnly: true })}>
          {t("仅开通主站交易", "Enable SDK-only trading")}
        </Button>}
        {setupOptions && <Button variant="outline" onClick={() => setSetup({ item: null, checkout: true })}>
          {t("开通收银台", "Enable checkout")}
        </Button>}
      </div>
      {items ? <Records title={t("Commerce 应用", "Commerce applications")} labels={[t("应用", "App"), t("店铺", "Storefront"), t("收银台", "Checkout"), t("状态", "Status"), t("操作", "Actions")]}>
        {items.map(item => <TableRow key={item.appKey}><TableCell>{item.appKey}</TableCell><TableCell>{item.shopPath || "—"}</TableCell>
          <TableCell>{item.checkoutPath || "—"}</TableCell>
          <TableCell>{item.salesEnabled ? t("可售", "Active") : t("暂停", "Paused")}</TableCell>
          <TableCell><div className="actions">
            {setupOptions && <>
              <Button variant="link" onClick={() => setSetup({ item })}>{t("店铺设置", "Storefront setup")}</Button>
              <Button variant="link" onClick={() => setSetup({ item, checkout: true })}>{t("收银台设置", "Checkout setup")}</Button>
            </>}
            <Button variant="link" onClick={() => setEditing(item)}>{t("配置", "Configure")}</Button>
          </div></TableCell></TableRow>)}
      </Records> : !error && <LoadingRows label={t("正在读取应用设置", "Loading application settings")} />}
    </>}
    {setupOptions && setup && <StorefrontSetup {...setup} options={setupOptions}
      {...{ request, token, t }} close={() => { setSetup(null); void load(); }}
      onSaved={onChange} />}
  </div>;
}

const permissions = { settings: "application:write", orders: "order:read", products: "product:read", connections: "provider:read" };

export function App({ hostContext = null, route, request = requestIframe } = {}) {
  const embedded = useEmbed(!hostContext);
  const context = hostContext ?? embedded.context;
  const error = hostContext ? "" : embedded.error;
  const [apps, setApps] = useState(() => {
    const initial = hostContext?.apps ?? null;
    if (hostContext) console.info("[commerce-esmapp] apps:init", { count: Array.isArray(initial) ? initial.length : null, initial });
    return initial;
  });
  const [appLocales, setAppLocales] = useState([]);
  const [iframeSelection, setSelection] = useState(null);
  const [iframeView, setIframeView] = useState("orders");
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const pathView = pathname => ({
    "/order": "orders",
    "/product": "products",
    "/connection": "connections",
    "/settings": "settings",
  }[pathname] || "orders");
  const view = route ? pathView(route.pathname) : iframeView;
  const selection = route?.selection ?? iframeSelection;
  const selectionRef = useRef(null);
  const token = context?.token;
  const locale = context?.locale || "zh-CN";
  const chinese = locale.startsWith("zh");
  const dark = context?.theme === "dark";
  const t = (zh, en) => chinese ? zh : en;
  const i18n = { t, displayTime: value => value ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—" };
  const money = ({ amountMinor, currency }) => {
    const format = new Intl.NumberFormat(locale, { style: "currency", currency });
    return format.format(amountMinor / (10 ** format.resolvedOptions().maximumFractionDigits));
  };
  const can = permission => (context?.perms || []).some(held =>
    matches(held, permission) || matches(held, `order-service:${permission}`) ||
    (typeof held === "string" && held.endsWith(`:${permission}`)));
  useEffect(() => {
    if (hostContext) return;
    document.documentElement.lang = locale;
    document.documentElement.classList.toggle("dark", dark);
  }, [locale, dark, Boolean(hostContext)]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    console.info("[commerce-esmapp] apps:request:start", { hasToken: Boolean(token) });
    request("apps", token).then(result => {
      const items = Array.isArray(result) ? result : (Array.isArray(result?.items) ? result.items : []);
      console.info("[commerce-esmapp] apps:request:success", { count: items.length, items });
      if (!active) return;
      setApps(items);
      setLoadError("");
      const chosen = selectionRef.current ?? context.commerceSelection ?? { app: items[0], order: null };
      if (!selectionRef.current) {
        selectionRef.current = chosen;
        setSelection(chosen);
      }
    }, error => { console.error("[commerce-esmapp] apps:request:error", error); if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [token, reload, request]);
  const appKey = selection?.app;
  const api = useCallback((resource, method, body) =>
    request(`apps/${encodeURIComponent(appKey)}/${resource}`, token, method, body), [appKey, token, request]);
  useEffect(() => {
    if (view !== "products" || !appKey || !token) return;
    let active = true;
    setAppLocales([]);
    api("market-settings").then(settings => { if (active) setAppLocales(settings.locales); }).catch(() => {});
    return () => { active = false; };
  }, [api, appKey, token, view]);
  const select = (app, order) => {
    if (route) return route.select(app, order);
    const choice = { app, order };
    selectionRef.current = choice;
    setSelection(choice);
    window.parent.postMessage({ type: "mosaic:commerce-selection", payload: choice }, new URL(document.baseURI).origin);
  };
  const activeView = can(permissions[view]) ? view : Object.keys(permissions).find(key => can(permissions[key]));
  if (context) console.info("[commerce-esmapp] view:computed", { activeView, permissions: context.perms, apps: apps?.length ?? null });
  const labels = { settings: t("应用设置", "App settings"), orders: t("订单", "Orders"), products: t("商品目录", "Products"), connections: t("支付连接", "Payment connections") };
  if (error || loadError) return <div className="app"><Failure t={t} error={error || loadError}
    retry={() => error ? location.reload() : setReload(count => count + 1)} /></div>;
  if (!apps) return <div className="app"><LoadingRows label={t("正在读取应用", "Loading applications")} /></div>;
  if (!activeView || (!apps.length && !can("application:write"))) return <div className="app" role="alert">{t("没有已授权的应用", "No authorized applications")}</div>;
  return <>
      {!route && <nav className="app flex flex-wrap gap-2" aria-label={t("Commerce 导航", "Commerce navigation")}>
        {Object.keys(permissions).filter(key => can(permissions[key])).map(key => <Button key={key} type="button"
          variant={activeView === key ? "default" : "outline"} aria-pressed={activeView === key}
          onClick={() => {
            if (key !== "orders" && selection?.order) select(appKey, null);
            setIframeView(key);
          }}>{labels[key]}</Button>)}
      </nav>}
      {activeView === "settings" ? <AppSettings {...{ request, token, t }} nativeWorkspace={!!hostContext} onChange={() => setReload(value => value + 1)} /> :
      !apps.includes(appKey) || selection?.order && !can("order:read")
        ? <div className="app" role="alert">{t("无权查看此应用或订单", "Application or order access denied")}</div>
        : <React.Fragment key={`${appKey}/${activeView}`}>
          {activeView === "orders" && <Orders {...{ api, can, i18n, money, route, overlayRoot: context?.overlayRoot }} orderNo={selection?.order} selectOrder={order => select(appKey, order)} />}
          {activeView === "products" && <Products {...{ api, money, t, route, locales: appLocales, overlayRoot: context?.overlayRoot }} canWrite={can("product:write")} canManageTypes={can("application:write")} />}
          {activeView === "connections" && <div className="app"><Connections {...{ api, t }} canWrite={can("provider:write")} workspace={Boolean(route)} /></div>}
        </React.Fragment>}
  </>;
}

if (typeof document !== "undefined" && document.getElementById("root")) createRoot(document.getElementById("root")).render(<App />);
