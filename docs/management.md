# Gestão das contribuições

`/gestao` é uma área restrita à conta `admin`. Lista até 20 registros por página, em ordem decrescente de recebimento; aceita busca por protocolo completo. Datas são apresentadas no horário de Brasília. O formulário público não exige login. Não há edição, exclusão, CSV público ou acesso à planilha histórica pela gestão.

O botão **Exportar todas as contribuições (.xlsx)** baixa uma planilha privada de todos os registros do Neon, independentemente da busca e da paginação. A exportação exige sessão válida e não consulta a planilha histórica. Datas ficam no horário de Brasília; data ausente fica em branco. Use armazenamento institucional autorizado e não compartilhe o arquivo fora da equipe autorizada. O portal recusa a exportação inteira se ela exceder 5.000 registros, 8.000.000 bytes na estimativa JSON da consulta, 32.767 unidades UTF-16 ou 253 quebras de linha em uma célula, ou 4.000.000 bytes no arquivo final. Nesse caso, solicite uma exportação supervisionada à equipe técnica.

## Configuração autorizada, somente Production

1. No Neon do PME (`pme-fraiburgo`, branch `production`, banco `pme`), crie `pme_reader` via SQL com `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, sem grupos administrativos nem propriedade. Aplique `db/003-reader.sql` como proprietário. Como role de runtime, confirme leitura de `pme.contributions` e ausência de escrita, DDL no schema `pme` ou leitura de `pme.blocked_protocols`. Não use `pme_writer`, não adicione permissões à role pública e não teste escrita com dados reais.
2. Defina a primeira senha do reader via cliente SQL privado e descartável, e imediatamente faça reset no Neon Console antes de usar a nova senha. A senha definitiva nunca entra em SQL, arquivos ou histórico de comandos. Cadastre a URL pooled do reader como `PME_ADMIN_DATABASE_URL` sensível, com usuário `pme_reader`, banco `/pme` e exclusivamente `?sslmode=verify-full`.
3. Escolha uma frase-senha aleatória (quatro ou cinco palavras, pelo menos 16 caracteres) e execute em terminal privado, sem gravação de sessão:

   ```bash
   read -rsp 'Senha do admin: ' PME_PASS; printf '\n'
   printf '%s' "$PME_PASS" | node scripts/management-verifier.mjs
   unset PME_PASS
   openssl rand -hex 32
   ```

   Cadastre as duas saídas como Secrets `PME_ADMIN_PASSWORD_HASH` e `PME_ADMIN_SESSION_KEY`, respectivamente. Não cadastre a senha em claro. Confira apenas nomes e escopos; não execute `env pull`, não cole valores no chat nem use `.env` ou argumentos para senhas.
4. Após aprovação para preparar produção, crie `pme_login_limiter` via SQL no mesmo banco com `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, sem grupos administrativos nem propriedade. Aplique `db/004-login-limiter.sql` como proprietário. Confira que a role executa apenas a função do contador no esquema `pme_auth`, sem acesso direto à tabela do contador ou às contribuições. `pme_reader` permanece somente leitura e não executa a função. Configure a senha desta role pelo mesmo fluxo seguro do reader e cadastre `PME_ADMIN_LIMITER_DATABASE_URL` como Secret exclusivamente em Production, no mesmo host pooled, banco `/pme` e query `?sslmode=verify-full`, com usuário `pme_login_limiter`. Preserve o WAF vigente da coleta pública.
5. A aplicação conta no Neon até cinco tentativas de login bem formadas por IP em uma janela de 60 s iniciada na primeira tentativa. O contador é compartilhado entre `/gestao`, `/api/gestao` e qualquer variação que chegue à Function. A sexta tentativa responde 429 com `Retry-After`, antes de verificar a senha; logout não consome tentativas. O backend usa `x-vercel-forwarded-for` do edge [conforme a documentação da Vercel](https://vercel.com/docs/headers/request-headers), não usa headers alternativos e não grava o IP bruto: grava o HMAC, início da janela e contagem. A remoção de entradas expiradas é oportunista durante novas tentativas, não uma garantia de eliminação ao completar 60 segundos. Ausência de IP confiável, resposta inesperada ou falha no contador impede login. Esse limite não substitui a frase-senha aleatória contra tentativas distribuídas.
6. Após autorização específica para publicação, verifique o ID promovido e faça smoke test no domínio oficial: GET anônimo mostra apenas login (`200`, `Cache-Control: private, no-store`); POST sem origem oficial dá 403; formulário malformado não toca o banco. Em sequência dentro de 60 s, alterne as duas URLs com login deliberadamente inválido: cinco respostas 401 e a sexta 429 com `Retry-After`; confira também que valores enviados pelo cliente nos headers de encaminhamento não escolhem outro contador na Vercel. Espere o prazo antes do login real e valide que o limite foi liberado. URLs alternativas de deployment não expõem dados. Se o header confiável ou o limite não funcionar conforme esperado, feche a gestão/retorne à revisão anterior. Verifique `GET /api/collection` separadamente. A operadora confirma login, listagem e saída sem replicar dados reais em tickets, chat ou logs. Uma gravação de teste em produção exige autorização própria.

## Sessão, rotação e recuperação

- Sessões duram 30 minutos a partir do login, sem renovação automática. Sair limpa o cookie do navegador; uma cópia anterior ainda seria válida até expirar. O navegador pode reter dados já exibidos em memória; não compartilhe computador/sessão sem as precauções institucionais.
- Para trocar a frase-senha, gere outro verificador e publique um novo deployment. Rotacionar a chave de sessão também invalida os cookies no novo deployment. Se houver suspeita de exposição, bloqueie primeiro a gestão no firewall, incluindo as URLs dos deploys antigos. Trocar um Secret não altera deployments existentes.
- Se a gestão falhar, mantenha a coleta pública em Neon: bloqueie só a gestão ou retorne à revisão Neon sem gestão, nunca à versão Sheets. Logging de operação não deve conter conteúdo, segredos ou protocolos.
- Conta única não oferece identificação individual de operadores. Não compartilhe a senha com pessoas sem autorização de leitura e não reutilize essa senha em nenhum outro sistema.

## Testes locais

Use Node 22.23.1 e `npm test`, `npm run build`, `npm run verify:catalog`. Para validar grants e consulta real, use o fixture PostgreSQL descartável de [neon-backend.md](neon-backend.md) com TLS e marcador; confirme ausência de testes pulados. O preview estático só serve `dist` em loopback e não expõe `/gestao` nem a API. Os testes HTTP locais usam fixtures sintéticas e não acessam a Vercel ou o Neon de produção.
