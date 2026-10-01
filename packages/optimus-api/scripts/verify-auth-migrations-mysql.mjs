#!/usr/bin/env node
/** Run the exact TypeORM history on a disposable MySQL database and drop it. */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import mysql from "mysql2/promise";

const database = `auth_rcam_probe_${randomBytes(5).toString("hex")}`;
const expectedMigrations = readdirSync("src/migrations").filter(name => /^\d{13}-.+\.ts$/.test(name)).length;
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
  if (Number(migrations[0]?.count) !== expectedMigrations || tables.length !== 3 || policy.length !== 1) {
    throw new Error(`Unexpected Auth migration state: migrations=${migrations[0]?.count}, tables=${tables.length}, policy=${policy.length}`);
  }
  const userTables = ['op_biz_client_user', 'op_biz_client_user_external_account', 'op_auth_external_identity',
    'op_auth_session', 'op_auth_account_identifier', 'op_auth_canonical_identity', 'op_auth_identifier_audit'];
  const [columns] = await connection.query("SELECT table_name, column_name, data_type, character_maximum_length, extra FROM information_schema.columns WHERE table_schema = ? AND table_name IN (?) AND column_name IN ('user_id','actor_user_id','owner_user_id')", [database, userTables]);
  if (columns.length !== 8 || columns.some(row => row.DATA_TYPE !== 'varchar' || Number(row.CHARACTER_MAXIMUM_LENGTH) !== 36 || row.EXTRA.includes('auto_increment'))) {
    throw new Error("UUID user key/reference columns are inconsistent");
  }
  const [keys] = await connection.query("SELECT constraint_name FROM information_schema.key_column_usage WHERE table_schema = ? AND referenced_table_name = 'op_biz_client_user'", [database]);
  if (keys.length !== 6) throw new Error("UUID user foreign keys are inconsistent");
  // Exercise the actual entity insert path, not just a manually supplied UUID.
  const verifyUuid = `
    require('reflect-metadata');
    const { createConnection } = require('typeorm');
    const { ClientUserEntity } = require('./src/business/client-user/entities/client-user.entity');
    (async () => {
      const db = await createConnection({ ...require('./ormconfig'), entities: [ClientUserEntity], migrations: [], synchronize: false, logging: false });
      try {
        const repo = db.getRepository(ClientUserEntity);
        const user = await repo.save(repo.create({ nickname: 'UUID migration probe' }));
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(user.userId)) throw Error('MySQL did not generate a UUID v4');
        if ((await repo.findOne({ userId: user.userId })).userId !== user.userId) throw Error('UUID lookup failed');
        const [domain] = await db.query('SELECT identity_domain_id FROM op_auth_identity_domain');
        await db.query('INSERT INTO op_auth_canonical_identity(identity_domain_id,user_id,canonical_issuer,canonical_subject,proof_source,verified_at) VALUES(?,?,?,?,?,?)', [domain.identity_domain_id, user.userId, 'https://accounts.google.com', 'uuid-probe', 'google-id-token', new Date()]);
        let rejected = false;
        try { await db.query('UPDATE op_auth_canonical_identity SET user_id = ?', [require('crypto').randomUUID()]); } catch { rejected = true; }
        if (!rejected) throw Error('MySQL UUID foreign key was not enforced');
      } finally { await db.close(); }
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
  `;
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--require", "ts-node/register", "-e", verifyUuid], {
      env: { ...process.env, DATABASE_PROVIDER: "mysql", DATABASE_NAME: database, DB_DATABASE: database }, stdio: ["ignore", "pipe", "pipe"],
    });
    let last = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { last = (last + String(chunk)).slice(-2000); });
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve() : reject(new Error(`MySQL UUID entity verification failed (${code}): ${last}`)));
  });
  console.log(`MySQL disposable database: ${expectedMigrations} TypeORM migrations, UUID generation/lookup and foreign keys verified`);
} finally {
  await connection.query(`DROP DATABASE IF EXISTS \`${database}\``);
  await connection.end();
}
