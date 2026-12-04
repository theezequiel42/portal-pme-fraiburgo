import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";

const headers = [
  "Recebido em (Brasília)",
  "Grupo de trabalho",
  "Objetivo",
  "Modalidade",
  "Estratégia",
  "Problema",
  "Proposta",
  "Justificativa",
  "Protocolo",
];
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
function reject() {
  throw new Error("Snapshot inválido");
}

export function convert(snapshot) {
  const { rows, blocked } = snapshot ?? {};
  if (
    !Array.isArray(rows) ||
    !Array.isArray(rows[0]) ||
    rows[0].length !== headers.length ||
    !headers.every((header, i) => rows[0][i] === header) ||
    !Array.isArray(blocked)
  )
    reject();
  const seen = new Set();
  function claim(id) {
    if (typeof id !== "string" || !uuid.test(id) || seen.has(id)) reject();
    seen.add(id);
    return id;
  }
  const contributions = rows.slice(1).map((row) => {
    if (
      !Array.isArray(row) ||
      row.length !== headers.length ||
      row.some((v) => typeof v !== "string" || v.includes("\0"))
    )
      reject();
    const [
      date,
      group_label,
      objective,
      mode,
      strategy,
      problem,
      proposal,
      justification,
      id,
    ] = row;
    if (
      !group_label ||
      !objective ||
      !["Geral", "Estratégia"].includes(mode) ||
      !proposal.trim()
    )
      reject();
    let received_at = null;
    if (date !== "Não registrada (formato anterior)") {
      const instant = new Date(`${date.replace(" ", "T")}-03:00`);
      if (
        !/^20[2-9]\d-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date) ||
        !Number.isFinite(+instant) ||
        clock.format(instant) !== date
      )
        reject();
      received_at = instant.toISOString();
    }
    return {
      request_id: claim(id),
      received_at,
      group_label,
      objective,
      mode,
      strategy,
      problem,
      proposal,
      justification,
    };
  });
  return { contributions, blocked: blocked.map(claim) };
}

const contributionsSource =
  "SELECT * FROM jsonb_populate_recordset(NULL::pme.contributions, $1::jsonb)";
const blockedSource =
  "SELECT value::uuid AS request_id FROM jsonb_array_elements_text($1::jsonb)";
async function compare(client, table, source, rows) {
  const {
    rows: [{ mismatch }],
  } = await client.query(
    `WITH expected AS (${source})
    SELECT EXISTS ((TABLE ${table} EXCEPT ALL TABLE expected)
       UNION ALL (TABLE expected EXCEPT ALL TABLE ${table})) AS mismatch`,
    [JSON.stringify(rows)],
  );
  if (mismatch) throw new Error("Divergência na conferência integral");
}

async function transaction(client, mode, database, work) {
  await client.query(mode);
  try {
    const {
      rows: [session],
    } = await client.query("SELECT current_database() AS name");
    if (session.name !== database) throw new Error("Banco inesperado");
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function verify(client, data) {
  await compare(
    client,
    "pme.contributions",
    contributionsSource,
    data.contributions,
  );
  await compare(client, "pme.blocked_protocols", blockedSource, data.blocked);
  return {
    contributions: data.contributions.length,
    blocked: data.blocked.length,
  };
}

export function verifySnapshot(client, data, database = "pme") {
  return transaction(
    client,
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    database,
    () => verify(client, data),
  );
}

export function importSnapshot(client, data, database = "pme") {
  return transaction(client, "BEGIN", database, async () => {
    await client.query(
      "LOCK TABLE pme.contributions, pme.blocked_protocols IN ACCESS EXCLUSIVE MODE",
    );
    const {
      rows: [{ occupied }],
    } = await client.query(
      "SELECT EXISTS (TABLE pme.contributions) OR EXISTS (TABLE pme.blocked_protocols) AS occupied",
    );
    if (occupied) throw new Error("Destino não vazio");
    await client.query(`INSERT INTO pme.contributions ${contributionsSource}`, [
      JSON.stringify(data.contributions),
    ]);
    await client.query(`INSERT INTO pme.blocked_protocols ${blockedSource}`, [
      JSON.stringify(data.blocked),
    ]);
    return verify(client, data);
  });
}

async function run(mode, file, expectedHost) {
  if (!["check", "import", "verify"].includes(mode) || !file)
    throw new Error("Argumentos inválidos");
  const data = convert(JSON.parse(await readFile(file, "utf8")));
  if (mode === "check")
    return {
      contributions: data.contributions.length,
      blocked: data.blocked.length,
    };
  const url = new URL(process.env.PME_MIGRATION_DATABASE_URL);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    url.hostname !== expectedHost ||
    !url.hostname.endsWith(".neon.tech") ||
    url.hostname.includes("-pooler.") ||
    url.pathname !== "/pme" ||
    url.hash ||
    url.searchParams.size !== 1 ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    throw new Error("Destino não autorizado");
  const client = new pg.Client({
    connectionString: url.href,
    connectionTimeoutMillis: 5000,
    enableChannelBinding: true,
  });
  try {
    await client.connect();
    return await (mode === "import" ? importSnapshot : verifySnapshot)(
      client,
      data,
    );
  } finally {
    await client.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [mode, file, host] = process.argv.slice(2);
  try {
    console.log(JSON.stringify(await run(mode, file, host)));
  } catch {
    console.error(
      "Operação não confirmada. Confira os argumentos, a fonte e o destino; se houve falha na importação, execute verify antes de tentar outra escrita.",
    );
    process.exitCode = 1;
  }
}
