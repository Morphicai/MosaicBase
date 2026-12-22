import { readFileSync } from "node:fs";
import { openMockCatalog } from "./catalog.mjs";
import { openMockDatabase, requireMockEnabled } from "./runtime.mjs";

const [accountId, file] = process.argv.slice(2);
try {
    requireMockEnabled(process.env);
    const document = JSON.parse(readFileSync(file ?? 0, "utf8"));
    if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error("Expected a JSON catalog object");
    const db = openMockDatabase(process.env.COMMERCE_MOCK_DB_PATH ?? "/data/commerce-mock.sqlite");
    try {
        console.log(JSON.stringify(openMockCatalog(db).apply(accountId, document)));
    } finally {
        db.close();
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
