import { getAuthTables } from 'better-auth/db';
import { writeFileSync } from 'node:fs';
import { authOptions } from '../src/options.mjs';
const schema = getAuthTables(authOptions());
const frozen = { betterAuthVersion: '1.7.6', models: Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, {
  modelName: value.modelName, fields: Object.fromEntries(Object.entries(value.fields).map(([name, field]) => [name, {
    type: field.type, required: field.required === true, unique: field.unique === true, index: field.index === true,
    ...(field.references ? { references: field.references } : {}),
    ...(typeof field.defaultValue !== 'function' && field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
  }])), indexes: value.indexes || [],
}])) };
writeFileSync(new URL('../src/db/schema-1.7.6.json', import.meta.url), JSON.stringify(frozen, null, 2) + '\n');
console.log(JSON.stringify({version:frozen.betterAuthVersion,tables:Object.keys(frozen.models).length}));
