import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
const root=resolve(import.meta.dirname,'..');
const require=createRequire(join(root,'packages/mosaic-admin/package.json'));
const ts=require('typescript');
const base=join(root,'packages/mosaic-admin/src');
const zh=JSON.parse(readFileSync(join(base,'lib/messages/zh-CN.json'),'utf8'));
const en=JSON.parse(readFileSync(join(base,'lib/messages/en-US.json'),'utf8'));
const errors=[];
function flatten(value,prefix='') { return Object.entries(value).flatMap(([key,item])=>typeof item==='object'?flatten(item,prefix+key+'.'):[[prefix+key,item]]); }
const english=new Map(flatten(en));
for(const [key,value] of flatten(zh)){
 if(!english.has(key))errors.push('Missing English key: '+key);
 const placeholders=s=>[...s.matchAll(/\{([a-z][a-z0-9]*)\}/g)].map(m=>m[1]).sort().join(',');
 if(placeholders(value)!==placeholders(english.get(key)||''))errors.push('Placeholder mismatch: '+key);
}
for(const [key] of flatten(en))if(!new Map(flatten(zh)).has(key))errors.push('Missing Chinese key: '+key);
for(const key of Object.keys(zh.adminUi))if(!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){2,5}$/.test(key))errors.push('Invalid interface key: '+key);
const files=[];
function collect(directory){for(const entry of readdirSync(directory,{withFileTypes:true})){if(['demo','ui'].includes(entry.name))continue;const p=join(directory,entry.name);if(entry.isDirectory())collect(p);else if(p.endsWith('.tsx')&&!p.endsWith('demo-core.tsx'))files.push(p);}}
collect(join(base,'components'));collect(join(base,'app/(workspace)'));
for(const file of files){const source=readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 function visit(node){
  if(ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)){
   const tag=node.tagName.getText(ast);
   if(['select','button','input','textarea','table','dialog'].includes(tag))errors.push(file+': direct '+tag+' control');
  }
  if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)||ts.isJsxText(node)){
   const value=node.text.trim();if(/[\u4e00-\u9fff]/.test(value)&&!['中文','简体中文'].includes(value))errors.push(file+': hard-coded interface copy '+value.slice(0,65));
  }
  if(ts.isCallExpression(node)&&['window.confirm','window.alert'].includes(node.expression.getText(ast)))errors.push(file+': native browser dialog');
  ts.forEachChild(node,visit);
 }visit(ast);
}
if(errors.length){for(const error of errors)console.error(error);process.exitCode=1;}else console.log(JSON.stringify({ok:true,files:files.length,interfaceKeys:Object.keys(zh.adminUi).length}));
