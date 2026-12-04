const fields = `request_id, received_at, group_label, objective, mode, strategy,
  problem, proposal, justification`;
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
    async list({ protocol, page = 1 } = {}) {
      const byProtocol = protocol != null;
      if (!validManagementFilter({ protocol, page })) {
        throw Object.assign(new Error("Filtro inválido."), { statusCode: 400 });
      }
      const { rows } = byProtocol
        ? await query(
            `SELECT ${fields} FROM pme.contributions WHERE request_id = $1::uuid`,
            [protocol],
          )
        : await query(
            `SELECT ${fields} FROM pme.contributions
            ORDER BY ${order} LIMIT 21 OFFSET $1`,
            [(page - 1) * pageSize],
          );
      return {
        records: rows.slice(0, pageSize),
        hasNext: !byProtocol && page < maxPage && rows.length > pageSize,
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
