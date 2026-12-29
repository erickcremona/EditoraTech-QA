import {AvisoEditorial,decidir,importar,ler,retomar,salvar} from './piloto-editorial.mjs';

const [acao,...args] = process.argv.slice(2);
const numeros = valor => /^[0-3]$/.test(valor ?? '') ? Number(valor) : -1;
const repo = process.cwd();

try {
  let resultado;
  if (acao==='importar' && args.length===1) resultado=importar(repo,args[0]);
  else if (acao==='retomar' && args.length===1) resultado=retomar(repo,args[0]);
  else if (acao==='decidir' && args.length===4) resultado=decidir(repo,args[0],numeros(args[1]),args[2],args[3]);
  else if (acao==='salvar' && args.length===2) resultado=salvar(repo,args[0],numeros(args[1]));
  else if (acao==='ler' && args.length===2) resultado=ler(repo,args[0],numeros(args[1]));
  else throw new AvisoEditorial('Escolha iniciar, retomar ou consultar uma revisão no guia do piloto.');
  process.stdout.write(JSON.stringify(resultado)+'\n');
} catch (error) {
  const mensagem = error instanceof AvisoEditorial ? error.message :
    'Não consegui concluir a operação local. Se você já tinha uma versão salva, retome para conferir. Não apague a pasta.';
  process.stdout.write(JSON.stringify({mensagem})+'\n');
  process.exitCode=1;
}
