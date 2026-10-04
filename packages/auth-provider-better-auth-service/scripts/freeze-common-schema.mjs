import { getAuthTables } from 'better-auth/db';
import { writeFileSync } from 'node:fs';
import { authOptions } from '../src/options.mjs';
// Run only when deliberately updating the schema for a new migration.
const schema = getAuthTables(authOptions({ schemaOnly: true }));
const extra = { user: { ...schema.user, fields: Object.fromEntries(['username', 'displayUsername', 'phoneNumber', 'phoneNumberVerified'].map(key => [key, schema.user.fields[key]])) }, passkey: schema.passkey };
for (const model of Object.values(extra)) for (const [key, field] of Object.entries(model.fields)) model.fields[key] = {
  type: field.type, required: field.required === true, ...(field.unique ? { unique: true } : {}), ...(field.index ? { index: true } : {}), ...(field.references ? { references: field.references } : {}),
};
writeFileSync(new URL('../src/db/common-methods-1.7.6.json', import.meta.url), JSON.stringify(extra, null, 2) + '\n');
