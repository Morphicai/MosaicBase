import { isBillingInterval, isMoney } from "@mosaic-base/commerce-contract";
import { MockError, transaction } from "./runtime.mjs";

const merchantIds = ["mock-manual", "mock-automatic"];
const sampleProduct = { externalProductId: "mock-pack", name: "Mock product", status: "active" };
const samplePrices = [
    { externalPriceId: "mock-pack-usd", name: "One-time", amountMinor: 700, purchaseType: "one_time", billingInterval: null },
    { externalPriceId: "mock-monthly-usd", name: "Monthly", amountMinor: 1200, purchaseType: "subscription", billingInterval: "month" },
    { externalPriceId: "mock-quarterly-usd", name: "Quarterly", amountMinor: 3200, purchaseType: "subscription", billingInterval: "quarter" },
    { externalPriceId: "mock-annual-usd", name: "Annual", amountMinor: 12000, purchaseType: "subscription", billingInterval: "year" },
].map(price => ({ ...price, externalProductId: sampleProduct.externalProductId, currency: "USD", status: "active", hasTrial: false }));
const idPattern = /^[A-Za-z0-9_-]{1,192}$/;
const pageSize = 25;

export function isMockMerchant(accountId) {
    return merchantIds.includes(accountId);
}

function catalogId(value) {
    if (typeof value !== "string" || !idPattern.test(value)) throw new MockError(400, "Invalid Mock catalog ID");
    return value;
}

function catalogDetails(item) {
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (!name || name.length > 160 || !["active", "archived"].includes(item.status)) {
        throw new MockError(400, "Mock catalog entries require a name and an active or archived status");
    }
    return { name, status: item.status };
}

function page(rows) {
    const items = rows.slice(0, pageSize).map(row => JSON.parse(row.body));
    return { items, nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null };
}

export function openMockCatalog(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS catalog_products (
        account_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account_id, id));
        CREATE TABLE IF NOT EXISTS catalog_prices (
        account_id TEXT NOT NULL, id TEXT NOT NULL, product_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account_id, id),
        FOREIGN KEY (account_id, product_id) REFERENCES catalog_products (account_id, id));
        CREATE INDEX IF NOT EXISTS catalog_prices_by_product ON catalog_prices (account_id, product_id, id);`);
    const readProduct = db.prepare("SELECT body FROM catalog_products WHERE account_id = ? AND id = ?");
    const readPrice = db.prepare("SELECT body FROM catalog_prices WHERE account_id = ? AND id = ?");
    const readPriceWithProduct = db.prepare(`SELECT price.body AS price, product.body AS product
        FROM catalog_prices AS price JOIN catalog_products AS product
          ON product.account_id = price.account_id AND product.id = price.product_id
        WHERE price.account_id = ? AND price.id = ?`);
    const listProducts = db.prepare("SELECT id, body FROM catalog_products WHERE account_id = ? AND id > ? ORDER BY id LIMIT ?");
    const listPrices = db.prepare("SELECT id, body FROM catalog_prices WHERE account_id = ? AND product_id = ? AND id > ? ORDER BY id LIMIT ?");
    const writeProduct = db.prepare(`INSERT INTO catalog_products VALUES (?, ?, ?)
        ON CONFLICT (account_id, id) DO UPDATE SET body = excluded.body`);
    const writePrice = db.prepare(`INSERT INTO catalog_prices VALUES (?, ?, ?, ?)
        ON CONFLICT (account_id, id) DO UPDATE SET body = excluded.body`);

    transaction(db, () => {
        const seedProduct = db.prepare("INSERT INTO catalog_products VALUES (?, ?, ?) ON CONFLICT DO NOTHING");
        const seedPrice = db.prepare("INSERT INTO catalog_prices VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING");
        const oldTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'price_fixtures'").get();
        const oldPrice = oldTable && db.prepare("SELECT body FROM price_fixtures WHERE id = ?");
        for (const accountId of merchantIds) {
            seedProduct.run(accountId, sampleProduct.externalProductId, JSON.stringify(sampleProduct));
            for (const price of samplePrices) {
                const old = oldPrice && oldPrice.get(price.externalPriceId);
                const seed = old ? { ...price, ...JSON.parse(old.body) } : price;
                seedPrice.run(accountId, price.externalPriceId, price.externalProductId, JSON.stringify(seed));
            }
        }
    });

    function getProduct(accountId, productId) {
        const row = readProduct.get(accountId, catalogId(productId));
        if (!row) throw new MockError(404, "Mock product not found");
        return JSON.parse(row.body);
    }

    function getPrice(accountId, priceId) {
        const row = readPrice.get(accountId, catalogId(priceId));
        if (!row) throw new MockError(404, "Mock price not found");
        return JSON.parse(row.body);
    }

    function availablePrice(accountId, { externalProductId, externalPriceId }) {
        const productId = catalogId(externalProductId);
        const row = readPriceWithProduct.get(accountId, catalogId(externalPriceId));
        if (!row) throw new MockError(404, "Mock price not found");
        const price = JSON.parse(row.price);
        if (price.externalProductId !== productId || price.status !== "active" || JSON.parse(row.product).status !== "active") {
            throw new MockError(409, "Mock price unavailable for this product");
        }
        return price;
    }

    function apply(accountId, { products = [], prices = [] } = {}) {
        if (!isMockMerchant(accountId)) throw new MockError(400, "Unknown Mock merchant");
        if (!Array.isArray(products) || !Array.isArray(prices) || (products.length === 0 && prices.length === 0)) {
            throw new MockError(400, "Supply products or prices as nonempty catalog data");
        }
        return transaction(db, () => {
            for (const entry of products) {
                const externalProductId = catalogId(entry?.externalProductId);
                const product = { externalProductId, ...catalogDetails(entry) };
                writeProduct.run(accountId, externalProductId, JSON.stringify(product));
            }
            for (const entry of prices) {
                const externalPriceId = catalogId(entry?.externalPriceId);
                const { externalProductId } = getProduct(accountId, entry.externalProductId);
                const { amountMinor, currency, billingInterval } = entry;
                const purchaseType = billingInterval === null ? "one_time" : "subscription";
                if (typeof currency !== "string" || !isMoney(entry) || (billingInterval !== null && !isBillingInterval(billingInterval)) ||
                    (entry.hasTrial !== undefined && entry.hasTrial !== false) ||
                    (entry.purchaseType !== undefined && entry.purchaseType !== purchaseType)) {
                    throw new MockError(400, "Mock prices require valid money and one-time, monthly, quarterly, or annual terms without a trial");
                }
                const existing = readPrice.get(accountId, externalPriceId);
                if (existing) {
                    const saved = JSON.parse(existing.body);
                    if (saved.externalProductId !== externalProductId || saved.currency !== currency || saved.billingInterval !== billingInterval) {
                        throw new MockError(409, "Use a new Mock price ID to change the product, currency, or billing interval");
                    }
                }
                const price = { externalPriceId, externalProductId, ...catalogDetails(entry), amountMinor, currency,
                    purchaseType, billingInterval, hasTrial: false };
                writePrice.run(accountId, externalPriceId, externalProductId, JSON.stringify(price));
            }
            return { accountId, products: products.length, prices: prices.length };
        });
    }

    return {
        listProducts: (accountId, cursor) => page(listProducts.all(accountId, cursor === undefined ? "" : catalogId(cursor), pageSize + 1)),
        listPrices(accountId, productId, cursor) {
            const product = getProduct(accountId, productId);
            return page(listPrices.all(accountId, product.externalProductId, cursor === undefined ? "" : catalogId(cursor), pageSize + 1));
        },
        getProduct, getPrice, availablePrice, apply,
    };
}
