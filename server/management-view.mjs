const escaped = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (input) => String(input).replace(/[&<>"']/g, (char) => escaped[char]);
const date = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "medium",
});

export function page(content) {
  // Override the site's no-referrer policy for these documents only: real
  // form POSTs must send Origin, without sending a referrer cross-origin.
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="referrer" content="same-origin"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gestão de contribuições — PME Fraiburgo</title><link rel="stylesheet" href="/style.css"></head><body><main class="management"><h1>Gestão de contribuições</h1>${content}</main></body></html>`;
}

export function messagePage(message) {
  return page(`<p>${escapeHtml(message)}</p><p><a href="/gestao">Voltar para a gestão</a></p>`);
}

export function loginPage(message = "") {
  return page(`${message ? `<p role="alert">${escapeHtml(message)}</p>` : ""}
<form method="post" action="/gestao">
  <input type="hidden" name="action" value="login">
  <p><label>Usuário <input name="username" autocomplete="username" required></label></p>
  <p><label>Senha <input type="password" name="password" autocomplete="current-password" required></label></p>
  <button type="submit">Entrar</button>
</form>`);
}

function renderRecord(record) {
  const received = record.received_at == null ? "Não registrada" : date.format(record.received_at);
  const metadata = [
    ["Recebido em (Brasília)", received], ["Grupo de trabalho", record.group_label],
    ["Objetivo", record.objective], ["Modalidade", record.mode], ["Estratégia", record.strategy],
  ].map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value || "—")}</dd>`).join("");
  const texts = [["Problema", record.problem], ["Proposta", record.proposal], ["Justificativa", record.justification]]
    .map(([label, value]) => `<h3>${label}</h3><div class="management-text">${escapeHtml(value || "—")}</div>`).join("");
  return `<article><h2>Protocolo ${escapeHtml(record.request_id)}</h2><dl>${metadata}</dl><details><summary>Ver contribuição</summary>${texts}</details></article>`;
}

export function listPage({ records, page: current, protocol, hasNext }) {
  const entries = records.length ? records.map(renderRecord).join("") : "<p>Nenhuma contribuição encontrada.</p>";
  const prev = current > 1 ? `<a href="/gestao?page=${current - 1}">Anterior</a>` : "";
  const next = hasNext ? `<a href="/gestao?page=${current + 1}">Próxima</a>` : "";
  return page(`<form method="post" action="/gestao"><input type="hidden" name="action" value="logout"><button type="submit">Sair</button></form>
<p>Aqui aparecem apenas as contribuições do Neon.</p>
<form method="get" action="/gestao">
  <input type="hidden" name="export" value="xlsx">
  <button type="submit">Exportar todas as contribuições (.xlsx)</button>
</form>
<form method="get" action="/gestao"><label>Protocolo <input name="protocol" maxlength="36" value="${escapeHtml(protocol ?? "")}" required></label> <button type="submit">Buscar</button> <a href="/gestao">Limpar</a></form>
${entries}${(prev || next) ? `<nav aria-label="Paginação">${prev} ${next}</nav>` : ""}`);
}
