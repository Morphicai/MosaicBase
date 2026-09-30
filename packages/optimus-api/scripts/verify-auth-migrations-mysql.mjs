#!/usr/bin/env node
/** Run the exact TypeORM history on a disposable MySQL database and drop it. */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";

const database = `auth_rcam_probe_${randomBytes(5).toString("hex")}`;
const connection = await mysql.createConnection({
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT || 3306),
  user: process.env.DATABASE_USERNAME,
  password: process.env.DATABASE_PASSWORD,
});

try {
  await connection.query(`CREATE DATABASE \`${database}\``);
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--require", "ts-node/register", "./node_modules/typeorm/cli.js", "migration:run", "-f", "ormconfig"], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_PROVIDER: "mysql", DATABASE_NAME: database, DB_DATABASE: database },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let last = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { last = (last + String(chunk)).slice(-2000); });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve(last) : reject(new Error(`TypeORM MySQL migration failed (${code}): ${last}`)));
  });
  const [migrations] = await connection.query(`SELECT COUNT(*) AS count FROM \`${database}\`.migrations`);
  const [tables] = await connection.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? AND table_name IN ('op_auth_account_identifier', 'op_auth_canonical_identity', 'op_auth_identifier_audit')", [database]);
  const [policy] = await connection.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = 'op_auth_identity_domain' AND column_name = 'link_policy'", [database]);
  if (Number(migrations[0]?.count) !== 16 || tables.length !== 3 || policy.length !== 1) {
    throw new Error(`Unexpected Auth migration state: migrations=${migrations[0]?.count}, tables=${tables.length}, policy=${policy.length}`);
  }
  console.log("MySQL disposable database: 16 TypeORM migrations and Auth ownership schema verified");
} finally {
  await connection.query(`DROP DATABASE IF EXISTS \`${database}\``);
  await connection.end();
}
