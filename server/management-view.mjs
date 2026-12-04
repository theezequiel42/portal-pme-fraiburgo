import { criteriaKeys, managementModes } from "./management-store.mjs";
import { groupLabel, groups } from "../src/domain.js";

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
    ["Modalidade", record.mode], ["Estratégia", record.strategy], ["Protocolo", record.request_id],
  ].map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value || "—")}</dd>`).join("");
  const texts = [["Problema", record.problem], ["Proposta", record.proposal], ["Justificativa", record.justification]]
    .map(([label, value]) => `<h3>${label}</h3><div class="management-text">${escapeHtml(value || "—")}</div>`).join("");
  const snippet = Array.from(record.proposal.trim().replace(/\s+/gu, " "));
  const preview = snippet.length > 180 ? `${snippet.slice(0, 180).join("")}…` : snippet.join("");
  return `<article><h2>${escapeHtml(record.objective || "Objetivo não registrado")}</h2>
    <p class="management-preview">${escapeHtml(preview)}</p><dl class="management-metadata">${metadata}</dl>
    <details><summary>Ver contribuição integral</summary>${texts}</details>
  </article>`;
}

const countFormat = new Intl.NumberFormat("pt-BR");
const groupLabels = groups.map(groupLabel);

function pageHref(filters, number) {
  const query = new URLSearchParams();
  for (const key of criteriaKeys) if (filters[key]) query.set(key, filters[key]);
  query.set("page", String(number));
  return escapeHtml(`/gestao?${query}`);
}

function filterForm(filters) {
  const dateInput = (key, label) => `<label>${label}<input type="date" name="${key}" value="${escapeHtml(filters[key] ?? "")}"></label>`;
  const textInput = (key, label) => `<label>${label}<input name="${key}" maxlength="200" value="${escapeHtml(filters[key] ?? "")}"></label>`;
  const groupOptions = groupLabels.map((label) => {
    const text = escapeHtml(label);
    return `<option value="${text}"${label === filters.group ? " selected" : ""}>${text}</option>`;
  }).join("");
  const previousGroup = filters.group && !groupLabels.includes(filters.group) ? escapeHtml(filters.group) : "";
  const previousOption = previousGroup ? `<option value="${previousGroup}" selected>Filtro anterior: ${previousGroup}</option>` : "";
  const modes = managementModes.map((mode) => `<option${mode === filters.mode ? " selected" : ""}>${mode}</option>`).join("");
  return `<form method="get" action="/gestao">
    <fieldset><legend>Filtrar contribuições</legend>
      <div class="management-filters">
        ${dateInput("from", "De (Brasília)")}${dateInput("to", "Até (Brasília)")}
        <label>Grupo de trabalho<select name="group"><option value="">Todos os grupos</option>${groupOptions}${previousOption}</select></label>
        ${textInput("objective", "Objetivo (contém)")}
        <label>Modalidade<select name="mode"><option value="">Todas</option>${modes}</select></label>
      </div>
      <button type="submit">Aplicar filtros</button> <a href="/gestao">Limpar filtros</a>
    </fieldset>
  </form>`;
}

export function listPage({ records, page: current, protocol, hasNext, total = records.length, ...filters }) {
  const filtered = Boolean(protocol || criteriaKeys.some((key) => filters[key]));
  const empty = total > 0 ? "Nenhuma contribuição nesta página." : filtered
    ? "Nenhum resultado para estes filtros." : "Ainda não há contribuições recebidas.";
  const entries = records.length ? records.map(renderRecord).join("") : `<p>${empty}</p>`;
  const prev = !protocol && current > 1 ? `<a href="${pageHref(filters, current - 1)}">Anterior</a>` : "";
  const next = hasNext && !protocol ? `<a href="${pageHref(filters, current + 1)}">Próxima</a>` : "";
  const count = `${countFormat.format(total)} ${total === 1 ? "contribuição encontrada" : "contribuições encontradas"}`;
  return page(`<form method="post" action="/gestao"><input type="hidden" name="action" value="logout"><button type="submit">Sair</button></form>
<p>Esta lista mostra os envios feitos pelo portal. O histórico da planilha anterior não está incluído.</p>
<form method="get" action="/gestao">
  <input type="hidden" name="export" value="xlsx">
  <button type="submit">Exportar todas as contribuições (.xlsx)</button>
</form>
<p>A exportação inclui todos os envios, mesmo com filtros ativos.</p>
${filterForm(filters)}
<form method="get" action="/gestao"><label>Protocolo <input name="protocol" maxlength="36" value="${escapeHtml(protocol ?? "")}" required></label> <button type="submit">Buscar protocolo</button> <a href="/gestao">Limpar busca</a></form>
<p>${count}${protocol ? "" : ` · Página ${current}`}</p>
${entries}${(prev || next) ? `<nav aria-label="Paginação">${prev} ${next}</nav>` : ""}`);
}
