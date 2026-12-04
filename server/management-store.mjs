const fields = `request_id, received_at, group_label, objective, mode, strategy,
  problem, proposal, justification`;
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
            ORDER BY received_at DESC NULLS LAST, request_id DESC LIMIT 21 OFFSET $1`,
            [(page - 1) * pageSize],
          );
      return {
        records: rows.slice(0, pageSize),
        hasNext: !byProtocol && page < maxPage && rows.length > pageSize,
      };
    },
  };
}
