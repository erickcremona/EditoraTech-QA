import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EditorialService } from '../packages/application/editorial-service.ts';
import { reviewPreview } from '../packages/domain/review.ts';

/** In-memory contract fixture only; not physical persistence or fault isolation. */
class FixtureRepository {
  works=new Map();
  receipts=new Map();
  failBefore=false;
  failAfter=false;
  commits=0;
  key(w,op){return w+':'+op;}
  async loadCurrent(w){
    const revisions=this.works.get(w);
    return revisions?.at(-1) ? structuredClone(revisions.at(-1)) : null;
  }
  async loadRevision(w,r){const revision=this.works.get(w)?.[r];return revision?structuredClone(revision):null;}
  async findReceipt(w,op){const r=this.receipts.get(this.key(w,op));return r?structuredClone(r):null;}
  async commit(req){
    if(this.failBefore)throw Error('fixture storage interruption before commit');
    const key=this.key(req.workId,req.operationId);
    const prior=this.receipts.get(key);
    if(prior)return prior.digest===req.digest?{kind:'replayed',receipt:structuredClone(prior)}:{kind:'duplicateOperation'};
    const revisions=this.works.get(req.workId)??[];
    const actual=revisions.at(-1)?.revision??null;
    if(actual!==req.expectedRevision)return {kind:'conflict'};
    assert.equal(req.next.id,req.workId);
    assert.equal(req.next.revision,actual===null?0:actual+1);
    const receipt={operationId:req.operationId,digest:req.digest,committedRevision:req.next.revision};
    // This synchronous section is the fixture's atomic boundary.
    this.works.set(req.workId,[...revisions,structuredClone(req.next)]);
    this.receipts.set(key,structuredClone(receipt));
    this.commits++;
    if(this.failAfter)throw Error('fixture response lost after commit');
    return {kind:'committed',receipt};
  }
}
const fingerprint={digest:async s=>createHash('sha256').update(s).digest('hex')};
const make=()=>{const repo=new FixtureRepository();return {repo,service:new EditorialService(repo,fingerprint)}};
const create={workId:'livro',operationId:'criar',expectedRevision:null,command:{type:'createWork',title:'O mapa da chuva'}};
const build=(revision,op,command,workId='livro')=>({workId,operationId:op,expectedRevision:revision,command});
const dest={chapterId:'cap',pageId:'p1'};
const page=w=>w.chapters[0].pages[0];
const code=c=>e=>e?.code===c;
async function base(service,source={kind:'text'}){
  await service.execute(create);
  await service.execute(build(0,'chapter',{type:'addChapter',chapterId:'cap',title:'A chuva'}));
  return service.execute(build(1,'page',{type:'addPage',...dest,title:'Página 1',source}));
}

test('ED-03-S1 — guardar e retomar rascunho, referência e posição com novo serviço',async()=>{
  const {repo,service}=make();
  const photo={id:'imagem',sha256:'b'.repeat(64),mime:'image/png',byteLength:200};
  await base(service,{kind:'photo',original:photo});
  await service.execute(build(2,'draft',{type:'editDraft',...dest,text:'Na [ilegível], choveu.\n'}));
  const position={journey:'paper',step:'transcricao',...dest};
  const result=await service.execute(build(3,'position',{type:'setPosition',position}));
  const reopened=await new EditorialService(repo,fingerprint).resume('livro');
  assert.deepEqual(reopened,result.work);
  assert.equal(page(reopened).draft,'Na [ilegível], choveu.\n');
  assert.deepEqual(page(reopened).source.original,photo);
  assert.deepEqual(reopened.position,position);
});

test('ED-03-S2 — concorrência em revisão esperada não sobrescreve a vencedora',async()=>{
  const {repo,service}=make();await base(service);
  const out=await Promise.allSettled([
    service.execute(build(2,'a',{type:'editDraft',...dest,text:'Ana.'})),
    service.execute(build(2,'b',{type:'editDraft',...dest,text:'Bia.'}))
  ]);
  assert.equal(out.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(out.find(x=>x.status==='rejected').reason.code,'CONFLICT');
  assert.equal(repo.commits,4);
  assert.equal((await service.resume('livro')).revision,3);
});

test('ED-03-S2 — falha antes do commit e resultado incerto depois não duplicam gravação',async()=>{
  const {repo,service}=make();await base(service);
  const req=build(2,'draft',{type:'editDraft',...dest,text:'Choveu.'});
  repo.failBefore=true;
  await assert.rejects(service.execute(req),/before commit/);
  assert.equal((await service.resume('livro')).revision,2);
  repo.failBefore=false;repo.failAfter=true;
  await assert.rejects(service.execute(req),/after commit/);
  assert.equal((await service.resume('livro')).revision,3);
  repo.failAfter=false;
  const reopened=new EditorialService(repo,fingerprint);
  const replay=await reopened.execute(req);
  assert.equal(replay.replayed,true);
  assert.equal(replay.work.revision,3);
  assert.equal(repo.commits,4);
  await assert.rejects(reopened.execute({...req,command:{...req.command,text:'OUTRO'}}),code('DUPLICATE_OPERATION'));
});

test('idempotência concorrente retorna o mesmo resultado e versão histórica',async()=>{
  const {repo,service}=make(); await base(service);
  const req=build(2,'draft',{type:'editDraft',...dest,text:'A chuva.'});
  const results=await Promise.all([service.execute(req),service.execute(req)]);
  assert.equal(results[0].work.revision,3);
  assert.deepEqual(results[0].work,results[1].work);
  assert.equal(results.filter(x=>x.replayed).length,1);
  await service.execute(build(3,'edit',{type:'editDraft',...dest,text:'Chuva azul.'}));
  assert.equal((await service.execute(req)).work.revision,3);
  assert.equal(repo.commits,5);
});

test('ED-03-S3 — recusa persiste e outra sugestão continua pendente',async()=>{
  const {repo,service}=make();await base(service);
  await service.execute(build(2,'draft',{type:'editDraft',...dest,text:'A chuva caiu.'}));
  await service.execute(build(3,'confirm',{type:'confirmText',...dest,versionId:'v1'}));
  const suggestions=[
    {id:'s1',kind:'clareza',start:2,end:7,expected:'chuva',replacement:'garoa',explanation:'Opção'},
    {id:'s2',kind:'portugues',start:8,end:12,expected:'caiu',replacement:'chegou',explanation:'Opção'}];
  await service.execute(build(4,'review',{type:'startReview',...dest,baseVersionId:'v1',suggestions}));
  await service.execute(build(5,'reject',{type:'decideSuggestion',...dest,suggestionId:'s1',decision:{kind:'reject'}}));
  const resumed=await new EditorialService(repo,fingerprint).resume('livro');
  assert.equal(page(resumed).review.items[0].decision.kind,'reject');
  assert.equal(page(resumed).review.items[1].decision,null);
  assert.equal(reviewPreview(page(resumed)),'A chuva caiu.');
});

test('isolamento de obra e snapshot canônico protegem outro trabalho e entradas mutáveis',async()=>{
  const {service}=make();await base(service);
  await service.execute({...create,workId:'outro',operationId:'criar',command:{type:'createWork',title:'Outra obra'}});
  await assert.rejects(service.execute(build(0,'id-estranho',{type:'editDraft',...dest,text:'errado'},'outro')),code('NOT_FOUND'));
  const req=build(2,'snapshot',{type:'editDraft',...dest,text:'Texto correto'});
  const inflight=service.execute(req);
  req.command.text='Mutação concorrente';
  assert.equal(page((await inflight).work).draft,'Texto correto');
  assert.equal((await service.resume('outro')).title,'Outra obra');
});

test('envelope contraditório não cria obra nem promove revisão',async()=>{
  const {repo,service}=make();
  await assert.rejects(service.execute({...create,expectedRevision:0}),code('INVALID_OPERATION'));
  await assert.rejects(service.execute({...create,command:{type:'addChapter',chapterId:'cap',title:'A'}}),code('INVALID_OPERATION'));
  const cyclic={...create};cyclic.extra=cyclic;
  await assert.rejects(service.execute(cyclic),code('INVALID_OPERATION'));
  assert.equal(repo.commits,0);
});
