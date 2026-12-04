const fields = `request_id, received_at, group_label, objective, mode, strategy,
  problem, proposal, justification`;
const order = "received_at DESC NULLS LAST, request_id DESC";
const maxExportRows = 5000;
const maxExportInputBytes = 8000000;
const pageSize = 20;
const maxPage = 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validManagementFilter({ protocol, page }) {
  return Number.isInteger(page) && page >= 1 && page <= maxPage &&
    (protocol == null || (typeof protocol === "string" && protocol.length === 36 && uuid.test(protocol)));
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
