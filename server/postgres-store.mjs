export function createPostgresStore(query) {
  return {
    async ready() {
      await query(`SELECT request_id FROM pme.contributions WHERE false
        UNION ALL SELECT request_id FROM pme.blocked_protocols WHERE false`);
    },
    async record(body) {
      const { group, objective, mode, strategy } = body.context;
      const values = [
        body.requestId,
        group,
        objective,
        mode,
        strategy,
        body.problem,
        body.proposal,
        body.justification,
      ];
      try {
        await query(
          `INSERT INTO pme.contributions
          (request_id, group_label, objective, mode, strategy, problem, proposal, justification)
          SELECT $1::uuid, $2, $3, $4, $5, $6, $7, $8
          WHERE NOT EXISTS (SELECT 1 FROM pme.blocked_protocols WHERE request_id = $1::uuid)
          ON CONFLICT (request_id) DO NOTHING`,
          values,
        );
      } catch {
        // A failed response may conceal a committed insert. Only read back.
      }
      const {
        rows: [row],
      } = await query(
        `SELECT group_label, objective, mode,
        strategy, problem, proposal, justification FROM pme.contributions WHERE request_id = $1`,
        [body.requestId],
      );
      if (!row) {
        const { rowCount } = await query(
          `SELECT request_id FROM pme.blocked_protocols WHERE request_id = $1`,
          [body.requestId],
        );
        if (rowCount) return "blocked";
        throw new Error("Contribution not confirmed");
      }
      const actual = [
        row.group_label,
        row.objective,
        row.mode,
        row.strategy,
        row.problem,
        row.proposal,
        row.justification,
      ];
      return actual.every((value, index) => value === values[index + 1])
        ? "recorded"
        : "conflict";
    },
  };
}
