import test from 'node:test';
import assert from 'node:assert/strict';
import { createWork, applyEditorialCommand as apply } from '../packages/domain/editorial.ts';
import { reviewPreview } from '../packages/domain/review.ts';

const photo={id:'foto-1',sha256:'a'.repeat(64),mime:'image/jpeg',byteLength:240};
const dest={chapterId:'cap-1',pageId:'pag-1'};
const page=w=>w.chapters[0].pages[0];
const cmd=(w,type,fields={})=>apply(w,{type,...dest,...fields});
function work(source={kind:'photo',original:photo}){
  const w=apply(createWork('obra','O mapa da chuva'),{type:'addChapter',chapterId:dest.chapterId,title:'A janela'});
  return cmd(w,'addPage',{title:'Página 1',source});
}
function confirmed(source={kind:'photo',original:photo},text='A chuva chegou. A janela abriu.'){
  return cmd(cmd(work(source),'editDraft',{text}),'confirmText',{versionId:'orig-1'});
}
function suggestion(id,base,expected,replacement,kind='portugues'){
  const start=base.indexOf(expected);assert.notEqual(start,-1);
  return {id,kind,start,end:start+expected.length,expected,replacement,explanation:'Conferência de português'};
}
const code=c=>e=>e?.code===c;

test('ED-01-S2 — capítulos/páginas organizados sem modificar o estado anterior',()=>{
  const base=work();
  let w=apply(base,{type:'addChapter',chapterId:'cap-2',title:'O jardim'});
  w=apply(w,{type:'orderChapters',ids:['cap-2','cap-1']});
  w=apply(w,{type:'renameChapter',chapterId:'cap-2',title:'O jardim azul'});
  w=cmd(w,'renamePage',{title:'Caderno 1'});
  w=cmd(w,'addPage',{pageId:'pag-2',title:'Caderno 2',source:{kind:'text'}});
  w=apply(w,{type:'orderPages',chapterId:'cap-1',ids:['pag-2','pag-1']});
  assert.equal(w.chapters[0].title,'O jardim azul');
  assert.deepEqual(w.chapters[1].pages.map(p=>p.id),['pag-2','pag-1']);
  assert.equal(w.chapters[1].pages[1].title,'Caderno 1');
  assert.equal(base.chapters.length,1);assert.equal(page(base).title,'Página 1');
  assert.throws(()=>apply(w,{type:'orderChapters',ids:['cap-1','outra']}),code('INVALID_ORDER'));
  assert.throws(()=>apply(w,{type:'addChapter',chapterId:'cap-1',title:'Duplicado'}),code('DUPLICATE_ID'));
});

test('ED-02-S3 — uma dúvida corrigida isoladamente; outra fica pendente, original intacto',()=>{
  const input='Choveu [ilegível].\nA [ilegível] abriu.';
  const before=cmd(work(),'editDraft',{text:input});
  const fixed=cmd(before,'resolveIllegible',{offset:input.indexOf('[ilegível]'),replacement:'ontem'});
  assert.equal(page(fixed).draft,'Choveu ontem.\nA [ilegível] abriu.');
  assert.equal(page(before).draft,input);
  assert.deepEqual(page(fixed).source,{kind:'photo',original:photo});
  assert.throws(()=>cmd(fixed,'confirmText',{versionId:'v1'}),code('UNRESOLVED_TEXT'));
  const done=cmd(fixed,'resolveIllegible',{offset:page(fixed).draft.indexOf('[ilegível]'),replacement:'janela'});
  const w=cmd(done,'confirmText',{versionId:'v1'});
  assert.equal(page(w).versions[0].kind,'transcription');
  assert.equal(page(w).versions[0].text,'Choveu ontem.\nA janela abriu.');
  assert.equal(page(w).draft,null);
  assert.throws(()=>cmd(w,'editDraft',{text:'substituição indevida'}),code('INVALID_STATE'));
});

test('ED-02-S4 — texto digitado é preservado exatamente, sem geração automática',()=>{
  const text='  Ana abriu a janela.\n   O céu estava cinza.  ';
  const w=confirmed({kind:'text'},text);
  assert.equal(page(w).versions[0].text,text);
  assert.equal(page(w).versions[0].kind,'original');
  assert.equal(page(w).review,null);
});

test('ED-04-S1 — pular revisão preserva transcrição confirmada',()=>{
  const base=confirmed();const saved=cmd(base,'skipReview');
  assert.deepEqual(page(saved).versions,page(base).versions);
  assert.equal(page(saved).review,null);
});

test('ED-04-S2 — aceita uma, rejeita outra, prévia explícita e original preservado',()=>{
  const w=confirmed(); const original=page(w).versions[0].text;
  let review=cmd(w,'startReview',{baseVersionId:'orig-1',suggestions:[
    suggestion('s1',original,'chuva','garoa'),
    suggestion('s2',original,'abriu','fechou','clareza')
  ]});
  review=cmd(review,'decideSuggestion',{suggestionId:'s1',decision:{kind:'accept'}});
  assert.throws(()=>cmd(review,'saveReview',{versionId:'v2',confirmedPreview:reviewPreview(page(review))}),code('PENDING_DECISIONS'));
  review=cmd(review,'decideSuggestion',{suggestionId:'s2',decision:{kind:'reject'}});
  const preview=reviewPreview(page(review));
  assert.equal(preview,'A garoa chegou. A janela abriu.');
  assert.throws(()=>cmd(review,'saveReview',{versionId:'v2',confirmedPreview:'stale preview'}),code('STALE_VERSION'));
  const saved=cmd(review,'saveReview',{versionId:'v2',confirmedPreview:preview});
  assert.deepEqual(page(saved).versions,[{id:'orig-1',kind:'transcription',text:original,parentId:null},{id:'v2',kind:'reviewed',text:preview,parentId:'orig-1'}]);
  assert.equal(page(saved).review,null);
  assert.equal(page(w).versions[0].text,original);
});

test('ED-04-S3 — proposta obsoleta e sobreposição não podem alterar texto',()=>{
  const w=confirmed(); const base=page(w).versions[0].text;
  assert.throws(()=>cmd(w,'startReview',{baseVersionId:'outro',suggestions:[suggestion('a',base,'chuva','garoa')]}),code('STALE_VERSION'));
  const wrong={...suggestion('a',base,'chuva','garoa'),expected:'não confere'};
  assert.throws(()=>cmd(w,'startReview',{baseVersionId:'orig-1',suggestions:[wrong]}),code('INVALID_SUGGESTION'));
  assert.throws(()=>cmd(w,'startReview',{baseVersionId:'orig-1',suggestions:[suggestion('a',base,'chuva chegou','garoa chegou'),suggestion('b',base,'chuva','garoa')]}),code('OVERLAPPING_SUGGESTIONS'));
  assert.equal(page(w).review,null);
});

test('ED-04 — edição de sugestão manual preserva restante e recusas não geram versão artificial',()=>{
  const w=confirmed();const base=page(w).versions[0].text;
  let r=cmd(w,'startReview',{baseVersionId:'orig-1',suggestions:[suggestion('s',base,'janela','porta','manual')]});
  r=cmd(r,'decideSuggestion',{suggestionId:'s',decision:{kind:'edit',replacement:'porta azul'}});
  assert.equal(reviewPreview(page(r)),'A chuva chegou. A porta azul abriu.');
  r=cmd(r,'decideSuggestion',{suggestionId:'s',decision:{kind:'reject'}});
  const done=cmd(r,'saveReview',{versionId:'v2',confirmedPreview:base});
  assert.equal(page(done).versions.length,1);
});

test('retomada associa fluxo, fase e origem de página; rejeita fase de outro fluxo',()=>{
  const w=work();
  const position={journey:'paper',step:'transcricao',...dest};
  const updated=apply(w,{type:'setPosition',position});
  assert.deepEqual(updated.position,position);
  assert.throws(()=>apply(w,{type:'setPosition',position:{...position,step:'exportar'}}),code('INVALID_POSITION'));
  assert.throws(()=>apply(w,{type:'setPosition',position:{...position,journey:'write',step:'escrever'}}),code('INVALID_POSITION'));
  assert.throws(()=>apply(w,{type:'setPosition',position:{...position,journey:'review',step:'versao'}}),code('INVALID_POSITION'));
  assert.throws(()=>cmd(w,'editDraft',{text:'\0'}),code('INVALID_TEXT'));
});
