const columns = ["request_id", "received_at", "group_label", "objective", "mode", "strategy",
  "problem", "proposal", "justification"];
const fields = columns.join(", ");
const order = "received_at DESC NULLS LAST, request_id DESC";
const maxExportRows = 5000;
const maxExportInputBytes = 8000000;
const pageSize = 20;
const maxPage = 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const criteriaKeys = ["from", "to", "group", "objective", "mode"];
export const managementModes = ["Geral", "Estratégia"];
const queryKeys = new Set(["page", "protocol", ...criteriaKeys]);
const nonPrintable = /[\u0000-\u001f\u007f\ufffd]/;
// Fold Portuguese labels the same way even in databases using the C locale.
const capitals = "ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁÂÃÉÊÍÓÔÕÚÜÇ";
const foldLabel = (sql) => `translate(${sql}, '${capitals}', '${capitals.toLowerCase()}')`;

function validDate(value) {
  if (typeof value !== "string" || value.length !== 10 ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function validManagementFilter({ protocol, page, from, to, group, objective, mode }) {
  if (!Number.isInteger(page) || page < 1 || page > maxPage) return false;
  if (protocol != null && (typeof protocol !== "string" || protocol.length !== 36 ||
      !uuid.test(protocol) || [from, to, group, objective, mode].some((v) => v != null))) return false;
  for (const day of [from, to]) if (day != null && !validDate(day)) return false;
  if (from && to && from > to) return false;
  for (const label of [group, objective]) {
    if (label != null && (typeof label !== "string" || !label.trim() ||
        label.length > 200 || nonPrintable.test(label))) return false;
  }
  return mode == null || managementModes.includes(mode);
}

export function parseManagementFilters(params) {
  const seen = new Set();
  for (const key of params.keys()) {
    if (!queryKeys.has(key) || seen.has(key)) return null;
    seen.add(key);
  }
  if (params.has("protocol") && params.size !== 1) return null;
  const rawPage = params.get("page") ?? "1";
  const page = Number(rawPage);
  if (String(page) !== rawPage) return null;
  const filter = { page, protocol: params.get("protocol") };
  for (const key of criteriaKeys) {
    const raw = params.get(key);
    if (raw == null || raw === "") continue;
    if (nonPrintable.test(raw) || raw.length > 200) return null;
    const value = key === "group" || key === "objective" ? raw.trim() : raw;
    if (value !== "") filter[key] = value;
  }
  return validManagementFilter(filter) ? filter : null;
}

export function createManagementStore(query) {
  return {
    async list({ protocol, page = 1, from, to, group, objective, mode } = {}) {
      if (!validManagementFilter({ protocol, page, from, to, group, objective, mode })) {
        throw Object.assign(new Error("Filtro inválido."), { statusCode: 400 });
      }
      if (protocol != null) {
        const { rows } = await query(
          `SELECT ${fields} FROM pme.contributions WHERE request_id = $1::uuid`, [protocol],
        );
        return { records: rows, hasNext: false, total: rows.length };
      }
      const offset = (page - 1) * pageSize;
      const { rows } = await query(`
        WITH matching AS MATERIALIZED (
          SELECT request_id, received_at FROM pme.contributions
          WHERE ($1::text IS NULL OR strpos(${foldLabel("group_label")}, ${foldLabel("$1::text")}) > 0)
            AND ($2::text IS NULL OR strpos(${foldLabel("objective")}, ${foldLabel("$2::text")}) > 0)
            AND ($3::text IS NULL OR mode = $3::text)
            AND ($4::date IS NULL OR received_at >= ($4::date::timestamp AT TIME ZONE 'America/Sao_Paulo'))
            AND ($5::date IS NULL OR received_at < (($5::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
        ), page_rows AS (
          SELECT request_id, received_at FROM matching
          ORDER BY ${order} LIMIT ${pageSize} OFFSET $6
        )
        SELECT ${columns.map((field) => `c.${field}`).join(", ")}, totals.total
        FROM (SELECT count(*) AS total FROM matching) totals
        LEFT JOIN page_rows p ON true
        LEFT JOIN pme.contributions c ON c.request_id = p.request_id
        ORDER BY p.received_at DESC NULLS LAST, p.request_id DESC`,
        [group ?? null, objective ?? null, mode ?? null, from ?? null, to ?? null, offset]);
      const total = Number(rows[0].total);
      return {
        records: rows.flatMap(({ total: _total, ...row }) => row.request_id === null ? [] : [row]),
        hasNext: page < maxPage && offset + pageSize < total,
        total,
      };
    },
    async exportRows() {
      const { rows: [{ records }] } = await query(`
        WITH candidates AS MATERIALIZED (
          SELECT ${fields} FROM pme.contributions ORDER BY ${order} LIMIT $1
        )
        SELECT CASE WHEN count(*) <= $2
          AND COALESCE(sum(octet_length(row_to_json(candidates)::text)), 0) <= $3
        THEN (SELECT COALESCE(json_agg(
          to_jsonb(c) || jsonb_build_object('received_at',
            to_char(c.received_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI:SS'))
          ORDER BY ${order}
        ), '[]'::json) FROM candidates c) END AS records
        FROM candidates`, [maxExportRows + 1, maxExportRows, maxExportInputBytes]);
      return records;
    },
  };
}
