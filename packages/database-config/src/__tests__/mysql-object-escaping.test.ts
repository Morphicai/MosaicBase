import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection } from "mysql2";
import { buildMysqlConfig } from "../database-config.mysql";

test("MySQL parameters cannot expand an object into injected column assignments", () => {
    const options = buildMysqlConfig() as any;
    const sql = "UPDATE user SET display_name = ? WHERE id = ?";
    const values = [{ name: "display", type: 0 }, "synthetic-user"];
    // Use the connection formatter: mysql2's top-level format helper always stringifies.
    // No constructor, socket or database connection is created.
    const connection = Object.create(Connection.prototype);
    connection.config = { namedPlaceholders: false, timezone: "Z", stringifyObjects: options.extra.stringifyObjects };
    const safe = connection.format(sql, values);
    assert.doesNotMatch(safe, /`type` = 0/);
    assert.match(safe, /display_name = '\[object Object\]'/);
    assert.match(safe, /id = 'synthetic-user'/);
});
