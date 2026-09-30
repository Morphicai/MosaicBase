import { readFileSync } from 'node:fs';
import { Table, TableIndex, TableForeignKey } from 'typeorm';

const schema = JSON.parse(readFileSync(new URL('../db/schema-1.7.6.json', import.meta.url), 'utf8'));
export class BetterAuthSchema1733440000000 {
  name = 'BetterAuthSchema1733440000000';
  async up(runner) {
    const sqlite = ['sqlite', 'better-sqlite3'].includes(runner.connection.options.type);
    for (const [key, model] of Object.entries(schema.models)) {
      if (await runner.hasTable(model.modelName)) continue;
      const indexed = new Set(Object.entries(model.fields).filter(([,field]) => field.unique || field.index || field.references).map(([field]) => field));
      for (const index of model.indexes) for (const field of index.fields) indexed.add(field);
      const columns = [{ name:'id', type:'varchar', length:'191', isPrimary:true }];
      for (const [name, field] of Object.entries(model.fields)) {
        const type = field.type === 'boolean' ? 'boolean' : field.type === 'number' ? 'int' : field.type === 'date' ? 'datetime' : indexed.has(name) ? 'varchar' : 'text';
        const column = { name, type, ...(type === 'varchar' ? { length: name === 'email' ? '255' : '191' } : {}), isNullable: !field.required, isUnique: field.unique };
        if (typeof field.defaultValue === 'boolean') column.default = field.defaultValue ? '1' : '0';
        if (typeof field.defaultValue === 'number') column.default = String(field.defaultValue);
        columns.push(column);
      }
      const foreignKeys = Object.entries(model.fields).filter(([,field]) => field.references && schema.models[field.references.model]).map(([name,field]) => new TableForeignKey({
        columnNames:[name],referencedTableName:schema.models[field.references.model].modelName,referencedColumnNames:[field.references.field],onDelete:field.references.onDelete || 'CASCADE',
      }));
      // MySQL requires parents first. Core tables precede plugin models in this frozen schema.
      await runner.createTable(new Table({ name:model.modelName, columns, foreignKeys }), true, true, true);
      for (const [name,field] of Object.entries(model.fields)) if (field.index && !field.unique) await runner.createIndex(model.modelName,new TableIndex({name:`IDX_ba_${key}_${name}`,columnNames:[name]}));
      for (const [index,definition] of model.indexes.entries()) await runner.createIndex(model.modelName,new TableIndex({name:`IDX_ba_${key}_${index}`,columnNames:definition.fields,isUnique:definition.unique || false}));
    }
  }
  async down() { throw new Error('Provider authentication history and keys require a reviewed backup restore'); }
}
