# EditoraTech QA

Espelho público de validação técnica contendo somente um recorte de código e testes do núcleo editorial, piloto TXT e exemplos fictícios. Não é a distribuição do aplicativo nem representa uma release aprovada. O código não utiliza serviços de IA nestes testes.

## Testes

Node.js 24.14.0 ou superior (linha 24).

`npm test`

Sem instalação de dependências ou credenciais; testes de dados sintéticos, com arquivos temporários isolados. O workflow inicial usa exclusivamente runners GitHub-hosted padrão Linux e Windows, sem serviços pagos, segredos, caches ou upload de artefatos.

O piloto TXT e os contratos de domínio/aplicação são testados separadamente. Resultados não demonstram execução nativa Windows/Android, interface gráfica, persistência definitiva ou aprovação de entrega. Uma limitação de host deve ser reportada como tal, não como teste concluído.

Avisos de atribuição em THIRD-PARTY-NOTICES.md.
