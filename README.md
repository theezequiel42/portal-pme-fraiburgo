# PME Fraiburgo — catálogo oficial

## Escopo disponível

Este repositório contém o catálogo do Anexo I da Lei nº 15.388, de 14 de abril de 2026, extraído da versão atualizada publicada pela Câmara dos Deputados:
https://www2.camara.leg.br/legin/fed/lei/2026/lei-15388-14-abril-2026-798950-normaatualizada-pl.html

Foram extraídas e verificadas programaticamente 464 linhas numeradas: 19 objetivos, 73 metas e 372 estratégias. O Anexo II não faz parte deste catálogo. Foi normalizado apenas o espaço em branco do HTML; redação, rótulos e pontuação foram conservados. A referência de cada linha é sua posição na sequência de linhas de tabela do HTML arquivado (`sourceRow`), não uma página do PDF.

- `data/pne-catalog.json`: catálogo hierarquizado por objetivo, com origem e SHA-256 da fonte.
- `sources/lei-15388-camara.html`: HTML da fonte oficial, arquivado para reprodutibilidade; não deve ser servido como aplicação.
- `sources/numbered-rows.json`: todas as linhas numeradas extraídas.
- `scripts/extract-catalog.py`: extrator Python sem dependências externas.

Reproduzir a extração:

```sh
python3 scripts/extract-catalog.py
```

As estratégias se vinculam ao objetivo, sem associação inferida com a meta imediatamente anterior. Rótulos editoriais dos grupos não fazem parte da transcrição legal.

## Produção

- [Portal público](https://portal-pme.vercel.app): qualquer pessoa pode enviar uma contribuição, sem login. Problema e justificativa são opcionais; proposta é obrigatória. O WAF limita envios a 10 tentativas por minuto por IP, o que pode afetar redes compartilhadas.
- [Área de gestão](https://portal-pme.vercel.app/gestao): a conta `admin` consulta as contribuições do Neon em modo somente leitura, com paginação e busca por protocolo. A sessão expira em 30 minutos. O backend limita o login a 5 tentativas por IP a cada 60 segundos, com o mesmo contador para as duas rotas que chegam à Function. Veja [configuração, operação e rotação de credenciais](docs/management.md).
- As novas contribuições são gravadas no PostgreSQL, no projeto Neon exclusivo do PME. A planilha anterior permanece como arquivo oficial do histórico. Não houve importação dos registros antigos: um reenvio recebe nova data e novo protocolo.

## Arquitetura

Formulário React, backend Node em Vercel Functions e PostgreSQL no Neon. Não há acesso ao Google no fluxo atual de coleta. As conexões de escrita, leitura da gestão e controle de tentativas são separadas; credenciais ficam exclusivamente no servidor. Veja [contrato do backend e procedimentos de operação](docs/neon-backend.md).

A gestão permite exportar uma planilha XLSX privada com as contribuições do Neon, sem aplicar os filtros da tela. Veja [formato, privacidade e limites da exportação](docs/management.md).

ReactDOMServer gera o catálogo integral e um estado inicial fechado; hydrateRoot usa a mesma árvore inicial. `App` não recebe configuração de coleta. Após hidratar, o cliente consulta `GET /api/collection`; apenas o status habilitado em tempo de execução permite preparar o formulário. `POST /api/contributions` valida contexto e campos e grava no PostgreSQL. A confirmação depende de releitura pelo backend. Falha de status impede iniciar a coleta; falha de envio não deve apagar o texto.

Os seletores controlam tanto a leitura quanto o assunto da contribuição. Depois de preparar o formulário, trocar grupo/objetivo/modalidade/estratégia atualiza diretamente um formulário vazio; com texto preenchido, a troca exige confirmação antes de descartar o rascunho. Cancelar ou Escape preserva seletores, assunto e texto. Não há botão separado para alterar o assunto. Durante o envio, a troca não é aplicada; após falha incerta, permanece o aviso para tentar confirmar o pedido original antes de descartá-lo. Não há persistência local, analytics nem credenciais no frontend. Estratégias pertencem ao objetivo, não a uma meta inferida.

## Executar e verificar

Node **22.23.1**, dependências fixadas em `package-lock.json`. Os testes de XLSX usam Python 3 (biblioteca padrão) para ler o arquivo de forma independente.

```sh
npm ci
npm run build
npm test
npm run verify:catalog
npm run preview
```

Executar como `fraiburgo` ou `Ezequiel`, sem privilégios elevados, com Node 22 compatível e diretório temporário gravável. O runner Node usa `--experimental-test-isolation=none` por restrição anterior do ambiente; isso não amplia permissões.

O build verifica as 464 linhas e gera somente HTML, JS, CSS e logo em `dist/`. Produção, Preview e Development usam o mesmo build fechado: não leem `institutional/forms.json` nem `PME_FORMS_CONFIG`, não geram configuração temporária e não embutem variáveis de credenciais. A coleta de produção depende da API e de configuração operacional do servidor, não de um bundle especial.

`npm run preview` serve apenas a allowlist de `dist/` em `127.0.0.1:4173`. Não implementa as Functions: o status indisponível mantém a coleta fechada. `.git/config`, `institutional/`, `sources/`, credenciais e caminhos desconhecidos retornam 404. Nunca servir a raiz do repositório.

Compatibilidade local: `npm run build:institutional` gera os mesmos ativos estáticos fechados em `institutional/build/`, sem ler configuração privada; `npm run preview:institutional` serve somente essa raiz, com a mesma allowlist, CSP e porta. Não ativa coleta, não lê `forms.json` e não usa `dist` como fallback.

`npm run test:browser` cobre o formulário público com API interceptada e o preview em execução. `node scripts/management-browser-test.mjs` cobre a origem dos formulários de login e saída da gestão, sem acessar produção. Instalações novas podem precisar de `npx playwright install chromium`. Para testar consultas, permissões e concorrência com PostgreSQL real sem tocar em produção, use o [cluster descartável com TLS](docs/neon-backend.md#validação-local).

## Histórico — Google Sheets e Forms

Os fluxos antigos não são mais usados para receber contribuições. Veja [implantação anterior](docs/deployment.md), [contrato legado do Sheets](docs/sheets-backend.md) e [evidências históricas](docs/validation.md). A configuração institucional histórica fica fora do Git e do build; não é necessário acessar ou reativar essas integrações para operar o Neon.

## Identidade e navegação

A identidade visual usa exclusivamente o PNG legítimo SME fornecido pelo usuário em `public/brand/sme-fraiburgo.png` (7342 × 1000, transparente). Origem exata: https://drive.google.com/file/d/1OOa2Rpf88djjHRnS_2MJi--6faQ4OSFp/view?usp=sharing . A arte contém brasão, separador, FRAIBURGO e SECRETARIA DE EDUCAÇÃO com lettering magenta. Preservar integralmente cores e proporção, sem crop, recoloração ou distorção. Cabeçalho com imagem fluida de altura automática, até 660px no desktop, sem legenda textual redundante. Manter o alt acessível “Fraiburgo — Secretaria de Educação” e o rodapé institucional “Município de Fraiburgo · Secretaria Municipal de Educação”.

Tokens: magenta principal #A8518A, variante escura #87396D para hover/links/foco e confirmação de troca, charcoal #373435, branco e fundos rosados muito claros. Bordas, avisos, rádios, botões e leitura usam essa identidade. Contrastes fornecidos para branco: magenta 4,989:1 e charcoal 12,316:1. Não atribuir significado semântico de erro à marca; cores semânticas podem ser definidas quando necessárias. O ativo municipal antigo e seu CSS de recorte não integram o build nem a allowlist do preview.

Grupo e objetivo mantêm selects nativos; estratégia usa `StrategyCombobox.jsx` com busca por texto/ID sem distinguir acentos/case. Texto legal integral, navegação por teclado, toque, foco e estados vazios devem permanecer acessíveis. Consulta e destaque não mudam seleção confirmada nem assunto da contribuição. Sem JavaScript ou com falha do módulo, o catálogo integral continua disponível em consulta estática por details, sem coleta.
