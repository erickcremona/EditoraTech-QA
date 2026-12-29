import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../packages');
const layers=['domain','contracts','application'];
const allowed={domain:new Set(['domain']),contracts:new Set(['domain','contracts']),application:new Set(layers)};
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):[join(dir,e.name)]);}
const items=layers.flatMap(layer=>files(join(root,layer))).filter(file=>file.endsWith('.ts'));
const layerOf=file=>relative(root,file).split(/[\\/]/)[0];

test('ED-10-S1 — dependências de núcleo são internas e apontam para camadas autorizadas',()=>{
  assert.ok(items.length>=5);
  const graph=new Map();
  for(const file of items){
    const src=readFileSync(file,'utf8');
    const dependencies=[];
    // Check static imports/reexports and direct dynamic imports.
    for(const [,specifier] of src.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)){
      assert.ok(specifier.startsWith('./')||specifier.startsWith('../'),`${file}: dependência não portátil ${specifier}`);
      const target=resolve(dirname(file),specifier);
      assert.ok(items.includes(target),`${file}: destino não pertence ao núcleo ${specifier}`);
      assert.ok(allowed[layerOf(file)].has(layerOf(target)),`${file}: camada proibida ${specifier}`);
      dependencies.push(target);
    }
    assert.doesNotMatch(src,/\b(?:fetch|XMLHttpRequest|window|document|process|require)\s*[.(]/,`${file}: poder de runtime no núcleo`);
    graph.set(file,dependencies);
  }
  const visited=new Set(),active=new Set();
  function visit(file){
    assert.ok(!active.has(file),`Dependência cíclica: ${file}`);
    if(visited.has(file))return;
    active.add(file);for(const dep of graph.get(file))visit(dep);active.delete(file);visited.add(file);
  }
  items.forEach(visit);
});

test('ED-10-S2 — a regra editorial fica no domínio, aplicação usa a transição compartilhada',()=>{
  const domain=readFileSync(join(root,'domain/editorial.ts'),'utf8');
  const application=readFileSync(join(root,'application/editorial-service.ts'),'utf8');
  assert.match(domain,/export function applyEditorialCommand/);
  assert.match(application,/import \{ applyEditorialCommand, createWork \} from '\.\.\/domain\/editorial\.ts'/);
  assert.match(application,/applyEditorialCommand\(current, saved\.command\)/);
  assert.doesNotMatch(application,/case 'confirmText'|case 'resolveIllegible'|case 'saveReview'/);
});
