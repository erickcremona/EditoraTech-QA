import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

const cli = fileURLToPath(new URL('../src/piloto-comando.mjs', import.meta.url));
const sample = 'Ela não sabia por onde começa. Depois, voltou pra casa.\r\n';
function setup(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'editorial-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const source = path.join(dir, 'capitulo.txt');
  fs.writeFileSync(source, '\uFEFF' + sample);
  function run(...args) {
    const proc = spawnSync(process.execPath, [cli, ...args], {cwd:dir,encoding:'utf8'});
    assert.ifError(proc.error);
    return {status:proc.status, body:JSON.parse(proc.stdout || proc.stderr)};
  }
  function ok(...args) {
    const result = run(...args);
    assert.equal(result.status, 0, JSON.stringify(result));
    return result.body;
  }
  return {dir, source, run, ok};
}

test('a jornada preserva o original e persiste só a alteração aprovada', t => {
  const {dir, source, ok, run} = setup(t);
  const bytes = fs.readFileSync(source);
  const first = ok('importar', source);
  assert.match(first.mensagem, /programa local não enviou o arquivo/);
  const {id} = first;
  const one = first.sugestao;
  assert.deepEqual([one.tipo,one.antes,one.depois], ['correção','por onde começa','por onde começar']);
  assert.ok(one.motivo);
  assert.doesNotMatch(JSON.stringify(first), /voltou pra casa/);
  const second = ok('decidir', id, String(first.revisao), one.id, 'aceitar');
  assert.equal(second.sugestao.tipo,'estilo');
  assert.equal(second.sugestao.antes,'voltou pra casa');
  assert.equal(ok('retomar', id).sugestao.id, second.sugestao.id);
  assert.equal(run('decidir', id, String(first.revisao), one.id, 'aceitar').status,1);
  assert.equal(run('salvar',id,String(second.revisao)).status,1);
  const third = ok('decidir', id, String(second.revisao), second.sugestao.id, 'manter');
  const saved = ok('salvar', id, String(third.revisao));
  assert.equal(saved.versao,1);
  assert.match(saved.mensagem,/retomar/i);
  assert.deepEqual(ok('retomar',id).decisoes, {correcao:'aceitar',estilo:'manter'});
  assert.equal(ok('ler',id,'1').texto, sample.replace('começa','começar'));
  assert.equal(ok('ler',id,'0').texto, sample);
  assert.deepEqual(fs.readFileSync(source), bytes);
  assert.deepEqual(fs.readFileSync(path.join(dir,'.editoratech',id,'original.txt')), bytes);
});

test('arquivo inválido é rejeitado sem montar o espaço da obra', t => {
  const {source,dir,run} = setup(t);
  const pdf = path.join(dir,'texto.pdf');
  fs.writeFileSync(pdf,'Texto');
  assert.equal(run('importar',pdf).status,1);
  fs.writeFileSync(source,Buffer.from([0xC3,0x28]));
  assert.equal(run('importar',source).status,1);
  fs.writeFileSync(source,Buffer.alloc(65537,65));
  assert.equal(run('importar',source).status,1);
  assert.equal(run('importar','//servidor/remoto.txt').status,1);
  assert.equal(run('importar',path.join(dir,'faltando.txt')).status,1);
  assert.equal(fs.existsSync(path.join(dir,'.editoratech')),false);
});

test('interrupção antes da promoção mantém a versão utilizável', async t => {
  const {dir,source,ok} = setup(t);
  const one = ok('importar',source);
  const two = ok('decidir',one.id,String(one.revisao),one.sugestao.id,'aceitar');
  const ready = ok('decidir',one.id,String(two.revisao),two.sugestao.id,'manter');
  const {salvar} = await import('../src/piloto-editorial.mjs');
  assert.throws(() => salvar(dir,one.id,ready.revisao,{publicar(){throw new Error('gravação interrompida');}}),/interrompida/);
  assert.equal(ok('retomar',one.id).versao,0);
  assert.equal(ok('ler',one.id,'0').texto,sample);
  assert.equal(ok('salvar',one.id,String(ready.revisao)).versao,1);
});

test('o validador rejeita propostas sobrepostas e edição obsoleta', async () => {
  const {validarPropostas} = await import('../src/piloto-editorial.mjs');
  const first = {id:'p1',inicio:0,antes:'abc',depois:'XYZ'};
  assert.throws(() => validarPropostas('abcdef',[first,{id:'p2',inicio:2,antes:'cd',depois:'CD'}]),/sobrepost/);
  assert.throws(() => validarPropostas('ABCdef',[first]),/atual/);
});

test('link simbólico de entrada é recusado quando o host permite criá-lo', t => {
  const {dir, source, run} = setup(t);
  const link = path.join(dir,'link.txt');
  try { fs.symlinkSync(source,link); }
  catch (error) {
    if (process.platform === 'win32' && ['EPERM','EACCES'].includes(error.code)) return t.skip('host Windows não permite criar o link');
    throw error;
  }
  assert.equal(run('importar',link).status,1);
  assert.equal(fs.existsSync(path.join(dir,'.editoratech')),false);
});
