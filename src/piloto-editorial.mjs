import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const MAX = 64 * 1024;
const MAX_RECORD = 8 * MAX;
const RULES = [
  {id:'correcao',tipo:'correção',antes:'por onde começa',depois:'por onde começar',
    motivo:'Depois de “não sabia por onde”, o infinitivo “começar” indica a ação.'},
  {id:'estilo',tipo:'estilo',antes:'voltou pra casa',depois:'voltou para casa',
    motivo:'“Para” é mais formal. Pode manter “pra” se combina com a sua voz.'},
];

export class AvisoEditorial extends Error {}
const recusar = mensagem => { throw new AvisoEditorial(mensagem); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const existe = destino => fs.lstatSync(destino,{throwIfNoEntry:false});

function local(input) {
  if (typeof input !== 'string' || !input || input.includes('\0') ||
      /^[\\/]{2}|^[a-z]+:\/\//i.test(input) ||
      (process.platform === 'win32' &&
       (/^[a-z]:(?![\\/])/i.test(input) || input.replace(/^[a-z]:/i,'').includes(':')))) {
    recusar('Escolha um arquivo de exemplo em uma pasta local, não um endereço de rede.');
  }
  return path.resolve(input);
}

// Verifica cada diretório, inclusive junctions no Windows. A pasta do projeto
// deve ser local e controlada pelo operador, sem outros escritores não confiáveis.
function verificar(destino, tipo) {
  if (destino !== path.dirname(destino)) verificar(path.dirname(destino),'dir');
  const stat = existe(destino);
  if (!stat || stat.isSymbolicLink() || !(tipo === 'dir' ? stat.isDirectory() : stat.isFile())) {
    recusar('Não foi possível abrir essa pasta ou arquivo local. Não use atalhos ou links.');
  }
  return stat;
}

function lerArquivo(destino, limite, semLinks = false) {
  const before = verificar(destino,'file');
  const fd = fs.openSync(destino,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) |
    (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    const after = verificar(destino,'file');
    const mesmo = s => s.dev === stat.dev && s.ino === stat.ino;
    if (!stat.isFile() || !mesmo(before) || !mesmo(after) || (semLinks && stat.nlink !== 1)) {
      recusar('O arquivo mudou ou tem links. Escolha uma cópia local comum e tente novamente.');
    }
    if (stat.size > limite) recusar('O arquivo é grande demais. Escolha um TXT de até 64 KiB.');
    const dados = Buffer.alloc(limite + 1);
    let n = 0;
    while (n < dados.length) {
      const lidos = fs.readSync(fd,dados,n,dados.length-n,n);
      if (!lidos) break;
      n += lidos;
    }
    if (n > limite) recusar('O arquivo é grande demais. Escolha um TXT de até 64 KiB.');
    const final = fs.fstatSync(fd);
    if (n !== final.size || stat.size !== final.size || stat.mtimeMs !== final.mtimeMs) {
      recusar('O arquivo mudou durante a leitura. Feche o editor e tente de novo.');
    }
    return dados.subarray(0,n);
  } finally { fs.closeSync(fd); }
}

function textoValido(dados) {
  let texto;
  try { texto = new TextDecoder('utf-8',{fatal:true}).decode(dados); }
  catch { recusar('Esse arquivo não está em UTF-8. Escolha outro TXT de exemplo.'); }
  if (!texto.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(texto)) {
    recusar('Escolha um TXT com texto legível e sem caracteres de controle.');
  }
  return texto;
}

export function validarPropostas(texto, propostas) {
  const ordenadas = [...propostas].sort((a,b)=>a.inicio-b.inicio);
  const ids = new Set();
  let fim = 0;
  for (const p of ordenadas) {
    if (!Number.isSafeInteger(p.inicio) || p.inicio < 0 || typeof p.antes !== 'string' ||
        !p.antes || typeof p.depois !== 'string' || ids.has(p.id) ||
        texto.slice(p.inicio,p.inicio+p.antes.length) !== p.antes) {
      recusar('Uma sugestão não corresponde ao texto atual. Retome a revisão antes de salvar.');
    }
    if (p.inicio < fim) recusar('Há sugestões sobrepostas. Não salvei nenhuma alteração.');
    fim = p.inicio+p.antes.length;
    ids.add(p.id);
  }
  return ordenadas;
}

function propostasDoExemplo(texto) {
  return validarPropostas(texto,RULES.flatMap(p=>{
    // As duas propostas só aparecem quando o trecho previsto é inequívoco.
    const padrao = p.id === 'correcao' ? /por onde começa(?=[.!?\s]|$)/gu : /voltou pra casa(?=[.!?\s]|$)/gu;
    const achados = [...texto.matchAll(padrao)];
    return achados.length === 1 ? [{...p,inicio:achados[0].index}] : [];
  }));
}

function pastaRaiz(repo) {
  const raiz = local(repo);
  verificar(raiz,'dir');
  return path.join(raiz,'.editoratech');
}
function pastaSessao(repo,id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) recusar('Use o código de uma revisão iniciada neste projeto.');
  return path.join(pastaRaiz(repo),id);
}
function gravarNovo(destino,dados) {
  const fd = fs.openSync(destino,'wx',0o600);
  try {
    fs.writeFileSync(fd,dados);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}
function salvarRegistro(pasta,estado,publicar = fs.linkSync) {
  const tmp = path.join(pasta,'.gravando-'+randomUUID());
  const dados = Buffer.from(JSON.stringify(estado)+'\n');
  if (dados.length > MAX_RECORD) recusar('A revisão excede o limite do piloto; a versão anterior permanece disponível.');
  const final = path.join(pasta,estado.revisao+'.json');
  try {
    gravarNovo(tmp,dados);
    // Link atômico e sem sobrescrita: o diário só vê entradas completas.
    publicar(tmp,final);
  } catch (error) {
    if (error.code === 'EEXIST') recusar('A revisão mudou. Retome para ver o estado atual.');
    throw error;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* um temporário não conta como versão */ }
  }
}

export function importar(repo, arquivo) {
  const fonte = local(arquivo);
  if (path.extname(fonte).toLowerCase() !== '.txt') recusar('Escolha um arquivo de exemplo com a extensão .txt.');
  const raiz = pastaRaiz(repo);
  const dentro = path.relative(raiz,fonte);
  if (dentro && !dentro.startsWith('..'+path.sep) && dentro !== '..' && !path.isAbsolute(dentro)) {
    recusar('Escolha um TXT de exemplo fora da pasta interna de revisões.');
  }
  const dados = lerArquivo(fonte,MAX,true);
  const texto = textoValido(dados);
  const propostas = propostasDoExemplo(texto);
  try { fs.mkdirSync(raiz,{mode:0o700}); } catch (error) { if(error.code!=='EEXIST') throw error; }
  verificar(raiz,'dir');
  const id = randomUUID();
  const pasta = pastaSessao(repo,id);
  fs.mkdirSync(pasta,{mode:0o700});
  const estado = {id,revisao:0,versao:0,originalSha256:hash(dados),propostas,decisoes:{},finalizado:false};
  try {
    gravarNovo(path.join(pasta,'original.txt'),dados);
    salvarRegistro(pasta,estado);
  } catch (error) {
    fs.rmSync(pasta,{recursive:true,force:true});
    throw error;
  }
  return resumo(estado,'Guardei uma cópia do original. O programa local não enviou o arquivo.');
}

function carregar(repo,id) {
  const pasta = pastaSessao(repo,id);
  verificar(pasta,'dir');
  const nomes = fs.readdirSync(pasta).filter(n=>/^[0-3]\.json$/.test(n)).sort();
  if (!nomes.length || nomes.some((n,i)=>n!==i+'.json')) {
    recusar('A revisão não está completa. Preserve a pasta e volte ao TXT de exemplo.');
  }
  const registros = nomes.map(n=>JSON.parse(lerArquivo(path.join(pasta,n),MAX_RECORD).toString('utf8')));
  const original = lerArquivo(path.join(pasta,'original.txt'),MAX,true);
  const digest = hash(original);
  if (registros.some((r,i)=>r.id!==id || r.revisao!==i || r.originalSha256!==digest)) {
    recusar('A revisão ou a cópia do original mudou fora do fluxo. Não salvei alterações.');
  }
  return {pasta,registros,estado:registros.at(-1),texto:textoValido(original)};
}
const proxima = estado => estado.propostas.find(p=>!Object.hasOwn(estado.decisoes,p.id));
function resumo(estado,mensagem) {
  const {id,revisao,versao,decisoes,finalizado} = estado;
  const sugestao = proxima(estado);
  return {id,revisao,versao,decisoes,finalizado,sugestao:sugestao ? {
    id:sugestao.id,tipo:sugestao.tipo,antes:sugestao.antes,depois:sugestao.depois,motivo:sugestao.motivo,
  }:null,mensagem,proximo:sugestao ? 'Você quer aceitar esta sugestão ou manter como está?' :
    finalizado ? 'A versão está salva. Você pode retomar com o código de revisão.' :
    estado.propostas.length ? 'Quer salvar somente as sugestões aceitas?' :
      'Não encontrei as frases do exemplo. Você pode retomar ou escolher o capítulo fictício incluído.'};
}
function conferir(estado,revisao) {
  if (estado.revisao !== revisao) recusar('A revisão mudou. Retome para ver o estado atual.');
  if (estado.finalizado) recusar('Esta revisão já foi encerrada. Retome para consultar o resultado.');
}
export function retomar(repo,id) {
  return resumo(carregar(repo,id).estado,'Encontrei a revisão salva neste computador.');
}
export function decidir(repo,id,revisao,proposta,escolha) {
  const {pasta,estado} = carregar(repo,id);
  conferir(estado,revisao);
  if (proxima(estado)?.id !== proposta || !['aceitar','manter'].includes(escolha)) {
    recusar('Decida apenas a sugestão que está na tela: aceitar ou manter como está.');
  }
  const novo = {...estado,revisao:revisao+1,decisoes:{...estado.decisoes,[proposta]:escolha}};
  salvarRegistro(pasta,novo);
  return resumo(novo,escolha==='manter' ? 'Esse trecho fica como você escreveu.' : 'Registrei a sua escolha. O original continua intacto.');
}
export function salvar(repo,id,revisao,{publicar}={}) {
  const {pasta,estado,texto} = carregar(repo,id);
  conferir(estado,revisao);
  if (proxima(estado)) recusar('Ainda há uma sugestão para decidir. Retome antes de salvar.');
  if (!estado.propostas.length) recusar('Não há sugestões para salvar neste capítulo de exemplo.');
  const aceitas = validarPropostas(texto,estado.propostas).filter(p=>estado.decisoes[p.id]==='aceitar');
  let versaoTexto = texto;
  for (const p of aceitas.reverse()) {
    versaoTexto = versaoTexto.slice(0,p.inicio)+p.depois+versaoTexto.slice(p.inicio+p.antes.length);
  }
  const novo = {...estado,revisao:revisao+1,versao:aceitas.length ? 1:0,finalizado:true,versaoTexto};
  salvarRegistro(pasta,novo,publicar);
  return resumo(novo,aceitas.length ?
    'Salvei a versão revisada aqui no computador sem alterar o original. Use o código desta revisão para retomar.' :
    'Guardei suas decisões sem alterar o texto. Use o código desta revisão para retomar.');
}
export function ler(repo,id,versao) {
  const {registros,texto} = carregar(repo,id);
  if (versao===0) return {versao,texto};
  const registro = registros.find(r=>r.versao===versao);
  if (!registro) recusar('Essa versão ainda não existe. Retome para verificar a última versão salva.');
  return {versao,texto:registro.versaoTexto};
}
