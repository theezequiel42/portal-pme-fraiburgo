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

## Arquitetura atual aprovada

O formulário continua público. A área `/gestao` tem login próprio e é somente leitura; veja [configuração e operação da gestão](docs/management.md).

Formulário React próprio, backend Node em Vercel Functions e armazenamento PostgreSQL em projeto Neon dedicado. Veja [contrato e procedimento de virada](docs/neon-backend.md). O código não depende do Google para coletar, mas a implantação anterior continua inalterada até a virada. Problema e justificativa são opcionais; proposta é obrigatória. Credenciais ficam exclusivamente no servidor.

ReactDOMServer gera o catálogo integral e um estado inicial fechado; hydrateRoot usa a mesma árvore inicial. `App` não recebe configuração de coleta. Após hidratar, o cliente consulta `GET /api/collection`; apenas o status habilitado em tempo de execução permite preparar o formulário. `POST /api/contributions` valida contexto e campos e grava no PostgreSQL. A confirmação depende de releitura pelo backend. Falha de status impede iniciar a coleta; falha de envio não deve apagar o texto.

Os seletores controlam tanto a leitura quanto o assunto da contribuição. Depois de preparar o formulário, trocar grupo/objetivo/modalidade/estratégia atualiza diretamente um formulário vazio; com texto preenchido, a troca exige confirmação antes de descartar o rascunho. Cancelar ou Escape preserva seletores, assunto e texto. Não há botão separado para alterar o assunto. Durante o envio, a troca não é aplicada; após falha incerta, permanece o aviso para tentar confirmar o pedido original antes de descartá-lo. Não há persistência local, analytics nem credenciais no frontend. Estratégias pertencem ao objetivo, não a uma meta inferida.

## Executar e verificar

Node **22.23.1**, dependências fixadas em `package-lock.json`.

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

## Histórico operacional — backend Google Sheets

Ver [implantação](docs/deployment.md) e [contrato do backend](docs/sheets-backend.md). As variáveis comuns de servidor são `COLLECTION_ENABLED`, `VERCEL_ENV`, `COLLECTION_ORIGIN` e `GOOGLE_SHEETS_ID`. A autenticação aceita conta de serviço ou, com `GOOGLE_AUTH_MODE=oauth`, a autorização Google existente, usando `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` e `GOOGLE_OAUTH_REFRESH_TOKEN` exclusivamente no servidor. Não criar nova conta de serviço quando o usuário autorizar reutilizar OAuth. Testes locais usam dados sintéticos; não equivalem a recebimento institucional. Resultados operacionais posteriores são registrados separadamente em `docs/validation.md`.

A implementação inicial não realizou chamadas Google nem deploy. Posteriormente, o usuário autorizou configuração, publicação no projeto Vercel vinculado e abertura da coleta reutilizando a autorização OAuth Google existente. A operação confirmou planilha privada da SME, um teste técnico gravado e relido nos oito campos e produção habilitada. Nenhuma credencial do Hermes foi alterada; valores de OAuth foram cadastrados como Secrets apenas em Production. Referências reais da planilha, deploy e teste ficam em `institutional/collection.json`, ignorado e fora do build. Ver evidências atuais e histórico em [docs/validation.md](docs/validation.md).

Foi ativada regra WAF de 10 tentativas POST por minuto por IP para `/api/contributions`; não autentica participantes e pode limitar uma rede escolar compartilhada. Capacidade operacional padrão de 500 contribuições, agora em uma única aba `Contribuições`, com uma linha por envio. Cabeçalhos legíveis, recebimento em horário de Brasília, filtro, primeira linha congelada, larguras adequadas, quebra de texto e linhas alternadas facilitam a sistematização. Protocolos são preservados. As abas individuais foram inicialmente ocultadas na migração; posteriormente, o usuário autorizou a limpeza dos testes e essas abas foram excluídas, junto com as linhas de teste. A tabela foi conferida vazia para início oficial, mantendo cabeçalho e formatação. O formato antigo não registrava data: a migração não inventa esse valor. Metadados técnicos invisíveis vinculados à planilha controlam duplicidade sem criar abas por pedido. Revogação/expiração da autorização OAuth pode interromper gravações; uma autorização ampla reutilizada não se torna restrita ao Sheets. Políticas de privacidade, retenção e participação continuam responsabilidade institucional.

`npm run test:browser` cobre a interface com API interceptada; instalações novas podem precisar de `npx playwright install chromium`. Relatar separadamente esses testes locais e a gravação real verificada.

## Histórico — pendências registradas para o backend Google Sheets

Evolução futura, ainda não implementada: reduzir a dependência da autorização OAuth compartilhada com o Hermes e detectar indisponibilidade real antes de novos envios. Houve falha de renovação com `invalid_grant`, compatível com autorização expirada ou revogada, sem confirmação do motivo específico. A autorização foi renovada, o Secret de Production atualizado e a mesma versão republicada; o usuário confirmou a resolução do problema de envio.

- [ ] Avaliar e, mediante aprovação específica, migrar para conta de serviço exclusiva do portal, compartilhando somente a planilha necessária como editora. O backend já suporta esse modo. Manter credenciais exclusivamente no servidor, como Secrets de Production, com proteção e rotação planejada; não alterar ou revogar a autorização do Hermes como parte da migração.
- [ ] Se OAuth de usuário for mantido, separar o cliente/autorização do portal, solicitar somente os escopos necessários e verificar a configuração de produção no Google Cloud. Aplicativos externos em `Testing` com esses escopos estão sujeitos à validade de sete dias do refresh token; o estado atual do aplicativo não foi confirmado. Autorizações com escopos Gmail também podem ser invalidadas por troca de senha. Nenhuma dessas hipóteses foi comprovada como causa específica do incidente.
- [ ] Implementar verificação periódica de renovação da autenticação e leitura do cabeçalho da planilha, sem criar contribuições, com alerta ao responsável. Atualmente, `GET /api/collection` verifica apenas a configuração estrutural e o ambiente, não a conectividade ou as permissões efetivas no Google.
- [ ] Distinguir indisponibilidade temporária de fechamento institucional na interface, evitando novos envios quando a integração estiver indisponível, sem apagar rascunhos nem perder UUID/corpo de tentativas incertas que precisam de reconciliação.
- [ ] Acrescentar diagnóstico interno por categoria de falha, sem registrar credenciais, tokens ou conteúdo das contribuições. Validar falhas de autenticação, leitura e recuperação com testes sintéticos; qualquer novo envio técnico real depende de autorização específica e releitura exata.

Referência oficial: [expiração e invalidação de refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration). Esta pendência não autoriza migração, criação de credenciais, alteração de configuração ou nova publicação automaticamente.

## Histórico — integração Google Forms descontinuada no portal

Na arquitetura anterior, o usuário autorizou publicação do Forms, verificação de prefill e uma resposta identificada como TESTE TÉCNICO — DESCONSIDERAR. Os registros anteriores descrevem confirmação nativa e releitura dos sete campos via API, incorporação desktop/celular e preservação do iframe. Naquela etapa não havia planilha vinculada; a resposta estava no Forms. Esses fatos não comprovam integração com Sheets nem definem o estado atual de publicação de qualquer recurso externo.

A configuração histórica permanece privada em `institutional/`, ignorada pelo Git, sem leitura ou migração automática. `PME_FORMS_CONFIG` não é mais usado. Não é necessário apagar ou inspecionar credenciais/configurações anteriores para construir o portal. A autorização histórica não autoriza novos envios autônomos. Documentos antigos sobre prefill/iframe devem ser lidos como histórico, não como instrução de ativação atual.

## Identidade e navegação

A identidade visual usa exclusivamente o PNG legítimo SME fornecido pelo usuário em `public/brand/sme-fraiburgo.png` (7342 × 1000, transparente). Origem exata: https://drive.google.com/file/d/1OOa2Rpf88djjHRnS_2MJi--6faQ4OSFp/view?usp=sharing . A arte contém brasão, separador, FRAIBURGO e SECRETARIA DE EDUCAÇÃO com lettering magenta. Preservar integralmente cores e proporção, sem crop, recoloração ou distorção. Cabeçalho com imagem fluida de altura automática, até 660px no desktop, sem legenda textual redundante. Manter o alt acessível “Fraiburgo — Secretaria de Educação” e o rodapé institucional “Município de Fraiburgo · Secretaria Municipal de Educação”.

Tokens: magenta principal #A8518A, variante escura #87396D para hover/links/foco e confirmação de troca, charcoal #373435, branco e fundos rosados muito claros. Bordas, avisos, rádios, botões e leitura usam essa identidade. Contrastes fornecidos para branco: magenta 4,989:1 e charcoal 12,316:1. Não atribuir significado semântico de erro à marca; cores semânticas podem ser definidas quando necessárias. O ativo municipal antigo e seu CSS de recorte não integram o build nem a allowlist do preview.

Grupo e objetivo mantêm selects nativos; estratégia usa `StrategyCombobox.jsx` com busca por texto/ID sem distinguir acentos/case. Texto legal integral, navegação por teclado, toque, foco e estados vazios devem permanecer acessíveis. Consulta e destaque não mudam seleção confirmada nem assunto da contribuição. Sem JavaScript ou com falha do módulo, o catálogo integral continua disponível em consulta estática por details, sem coleta.
