# Gestão das contribuições

`/gestao` é uma área restrita à conta `admin`. Lista até 20 registros por página, em ordem decrescente de recebimento; aceita busca por protocolo completo. Datas são apresentadas no horário de Brasília. O formulário público não exige login. Não há edição, exclusão, CSV público ou acesso à planilha histórica pela gestão.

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
4. Antes de publicar, configure no WAF do projeto um limite de cinco POSTs de gestão por IP/60 s, com 429, cobrindo `/gestao`, o caminho interno `/api/gestao` e as variações que a plataforma encaminha. Use um contador comum, não uma regra distinta por URL. Preserve os limites da coleta pública. Se não puder verificar a cobertura real e o 429, não publique. O limite por IP não protege sozinho contra tentativas distribuídas; use frase-senha aleatória. A aplicação só responde no host oficial em Production.
5. Após autorização de publicação, promova a revisão testada, verifique o ID e faça smoke test no domínio oficial: GET sem sessão mostra apenas login (`200`, `Cache-Control: private, no-store`); POST sem origem oficial dá 403; POST inválido não toca o banco; URLs alternativas não expõem dados. Verifique formulário público e `GET /api/collection` separadamente. A operadora confirma login, listagem e saída no próprio browser, sem replicar dados reais em tickets, chat ou logs. Uma gravação de teste em produção exige autorização própria.

## Sessão, rotação e recuperação

- Sessões duram 30 minutos a partir do login, sem renovação automática. Sair limpa o cookie do navegador; uma cópia anterior ainda seria válida até expirar. O navegador pode reter dados já exibidos em memória; não compartilhe computador/sessão sem as precauções institucionais.
- Para trocar a frase-senha, gere outro verificador e publique um novo deployment. Rotacionar a chave de sessão também invalida os cookies no novo deployment. Se houver suspeita de exposição, bloqueie primeiro a gestão no firewall, incluindo as URLs dos deploys antigos. Trocar um Secret não altera deployments existentes.
- Se a gestão falhar, mantenha a coleta pública em Neon: bloqueie só a gestão ou retorne à revisão Neon sem gestão, nunca à versão Sheets. Logging de operação não deve conter conteúdo, segredos ou protocolos.
- Conta única não oferece identificação individual de operadores. Não compartilhe a senha com pessoas sem autorização de leitura e não reutilize essa senha em nenhum outro sistema.

## Testes locais

Use Node 22.23.1 e `npm test`, `npm run build`, `npm run verify:catalog`. Para validar grants e consulta real, use o fixture PostgreSQL descartável de [neon-backend.md](neon-backend.md) com TLS e marcador; confirme ausência de testes pulados. O preview estático só serve `dist` em loopback e não expõe `/gestao` nem a API. Os testes HTTP locais usam fixtures sintéticas e não acessam a Vercel ou o Neon de produção.
