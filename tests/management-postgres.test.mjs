import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  connectionString,
  postgresFixture,
  schema,
} from "./postgres-fixture.mjs";

async function managementFixture(t) {
  const url = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hash ||
    url.search !== "?sslmode=verify-full"
  ) {
    throw new Error("Use verify-full TLS for the disposable database");
  }
  const pool = await postgresFixture(t);
  const {
    rows: [connection],
  } = await pool.query(`SELECT ssl,
    host(inet_server_addr()) AS host, inet_server_port() AS port
    FROM pg_stat_ssl WHERE pid = pg_backend_pid()`);
  assert.deepEqual(connection, {
    ssl: true,
    host: "127.0.0.1",
    port: Number(url.port),
  });
  await schema(pool);
  return pool;
}

const insertContributions = `INSERT INTO pme.contributions
  (request_id, received_at, group_label, objective, mode, strategy,
   problem, proposal, justification)`;

const protocolFor = (index) =>
  `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`;

test(
  "reader só consulta contribuições",
  { skip: !connectionString },
  async (t) => {
    const pool = await managementFixture(t);
    const client = await pool.connect();
    let created = false;
    try {
      await client.query(`CREATE ROLE pme_reader LOGIN NOSUPERUSER NOCREATEDB
      NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
      created = true;
      await client.query(
        await readFile(
          new URL("../db/003-reader.sql", import.meta.url),
          "utf8",
        ),
      );
      const {
        rows: [settings],
      } = await client.query(`SELECT setconfig
      FROM pg_db_role_setting WHERE setdatabase = 0 AND setrole = 'pme_reader'::regrole`);
      assert.deepEqual(settings?.setconfig.sort(), [
        "default_transaction_read_only=on",
        "statement_timeout=4s",
      ]);
      const insert = `${insertContributions} VALUES ($1, now(), 'g', 'o', 'Geral', '', '', 'texto', '')`;
      await client.query(insert, [protocolFor(1)]);
      await client.query("INSERT INTO pme.blocked_protocols VALUES ($1)", [
        protocolFor(2),
      ]);
      await client.query("SET ROLE pme_reader");
      const { rows } = await client.query(
        "SELECT request_id, proposal FROM pme.contributions",
      );
      assert.deepEqual(rows, [
        { request_id: protocolFor(1), proposal: "texto" },
      ]);
      const { createManagementStore } = await import("../server/management-store.mjs");
      const exported = await createManagementStore(client.query.bind(client)).exportRows();
      assert.equal(exported.length, 1);
      assert.equal(exported[0].request_id, protocolFor(1));
      assert.equal(exported[0].proposal, "texto");
      assert.equal((await createManagementStore(client.query.bind(client)).list({ mode: "Geral" })).total, 1);
      await assert.rejects(client.query(insert, [protocolFor(3)]), {
        code: "42501",
      });
      for (const sql of [
        "UPDATE pme.contributions SET proposal = 'outro'",
        "DELETE FROM pme.contributions",
        "CREATE TABLE pme.reader_write (id integer)",
        "SELECT request_id FROM pme.blocked_protocols",
      ]) {
        await assert.rejects(client.query(sql), { code: "42501" });
      }
    } finally {
      try {
        if (created) {
          await client.query(
            "ROLLBACK; RESET ROLE; DROP OWNED BY pme_reader; DROP ROLE pme_reader",
          );
        }
      } finally {
        client.release();
      }
    }
  },
);

test(
  "lista ordenada com página e protocolo",
  { skip: !connectionString },
  async (t) => {
    const pool = await managementFixture(t);
    const { createManagementStore } =
      await import("../server/management-store.mjs");
    const store = createManagementStore(pool.query.bind(pool));
    const ids = Array.from({ length: 22 }, (_, i) => protocolFor(i + 1));
    // Give the null date the highest UUID and the latest date the lowest UUID.
    [ids[0], ids[21]] = [ids[21], ids[0]];
    await pool.query(
      `${insertContributions}
    SELECT ($1::uuid[])[i],
      CASE i WHEN 1 THEN NULL
             WHEN 2 THEN '2026-11-01T12:00:00Z'::timestamptz
             WHEN 22 THEN '2026-11-03T12:00:00Z'::timestamptz
             ELSE '2026-11-02T12:00:00Z'::timestamptz END,
      'Educação', 'Objetivo 1', 'Estratégia', '1.1', 'Questão', 'Ação' || chr(10) || 'Próxima linha', 'Razão'
    FROM generate_series(1, 22) AS fixture(i)`,
      [ids],
    );

    const first = await store.list({ page: 1 });
    assert.deepEqual(
      first.records.map((record) => record.request_id),
      ids.slice(2).reverse(),
    );
    assert.equal(first.hasNext, true);
    const second = await store.list({ page: 2 });
    assert.deepEqual(
      second.records.map((record) => record.request_id),
      [ids[1], ids[0]],
    );
    assert.equal(second.records[1].received_at, null);
    assert.equal(second.hasNext, false);
    assert.deepEqual(await store.list({ page: 3 }), {
      records: [],
      hasNext: false,
      total: 22,
    });
    assert.deepEqual(
      await store.list({ protocol: ids[21].toUpperCase(), page: 2 }),
      {
        records: [
          {
            request_id: ids[21],
            received_at: new Date("2026-11-03T12:00:00Z"),
            group_label: "Educação",
            objective: "Objetivo 1",
            mode: "Estratégia",
            strategy: "1.1",
            problem: "Questão",
            proposal: "Ação\nPróxima linha",
            justification: "Razão",
          },
        ],
        hasNext: false,
        total: 1,
      },
    );
    assert.deepEqual(await store.list({ protocol: protocolFor(23), page: 1 }), {
      records: [],
      hasNext: false,
      total: 0,
    });
    const exported = await store.exportRows();
    assert.deepEqual(exported.map((row) => row.request_id),
      ids.toReversed());
    assert.equal(exported[0].received_at, "2026-11-03 09:00:00");
    assert.equal(exported[0].proposal, "Ação\nPróxima linha");
    assert.equal(exported.at(-1).received_at, null);
    await pool.query(`${insertContributions}
    SELECT ('b0000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
      NULL, 'g', 'o', 'Geral', '', '', 'texto', ''
    FROM generate_series(1, 19979) AS fixture(i)`);
    const last = await store.list({ page: 1000 });
    assert.equal(last.records.length, 20);
    assert.equal(last.hasNext, false);
    assert.equal(await store.exportRows(), null);
    await pool.query("DELETE FROM pme.contributions");
    assert.deepEqual(await store.exportRows(), []);
    await pool.query(`${insertContributions}
      SELECT $1, NULL, 'g', 'o', 'Geral', '', '', repeat('x', 8000001), ''`,
      [protocolFor(1)]);
    assert.equal(await store.exportRows(), null);
  },
);

test("lista combina filtros de Brasília com contagem além da página", { skip: !connectionString }, async (t) => {
  const pool = await managementFixture(t);
  const { createManagementStore } = await import("../server/management-store.mjs");
  const store = createManagementStore(pool.query.bind(pool));
  const ids = Array.from({ length: 26 }, (_, i) => protocolFor(i + 1));
  await pool.query(`${insertContributions}
    SELECT ($1::uuid[])[i],
      CASE i WHEN 22 THEN '2026-11-01T02:59:59Z'::timestamptz
             WHEN 23 THEN '2026-11-02T03:00:00Z'::timestamptz
             WHEN 24 THEN NULL
             ELSE '2026-11-01T03:00:00Z'::timestamptz END,
      CASE WHEN i = 25 THEN 'Educação X ABC' ELSE 'Educação % ABC' END,
      CASE WHEN i = 26 THEN 'Objetivo X' ELSE 'Objetivo _' END,
      'Estratégia', '1.1', '', 'Proposta', ''
    FROM generate_series(1, 26) AS fixture(i)`, [ids]);
  const filter = { from: "2026-11-01", to: "2026-11-01", group: "EDUCAÇÃO %",
    objective: "objetivo _", mode: "Estratégia" };
  const first = await store.list(filter);
  assert.equal(first.total, 21);
  assert.equal(first.hasNext, true);
  assert.deepEqual(first.records.map(({ request_id }) => request_id), ids.slice(1, 21).reverse());
  assert.deepEqual((await store.list({ ...filter, page: 2 })).records.map((r) => r.request_id), [ids[0]]);
  assert.deepEqual(await store.list({ ...filter, page: 3 }), { records: [], hasNext: false, total: 21 });
  assert.equal((await store.list({ ...filter, mode: "Geral" })).total, 0);
  assert.equal((await store.list({ to: "2026-11-01" })).total, 24);
  assert.equal((await store.list({ from: "2026-11-01" })).total, 24);
});

test("filtros inválidos não consultam o banco", async () => {
  const { createManagementStore } =
    await import("../server/management-store.mjs");
  const store = createManagementStore(() =>
    assert.fail("filtro inválido consultou o banco"),
  );
  for (const page of [0, 1001, 1.5, "1", null, NaN]) {
    await assert.rejects(store.list({ page }), { statusCode: 400 });
  }
  for (const protocol of ["", "inexistente", `${protocolFor(1)}\n`, 1]) {
    await assert.rejects(store.list({ page: 1, protocol }), {
      statusCode: 400,
    });
  }
  for (const filter of [{ from: "2026-04-31" }, { group: 123 }, { mode: "inválida" }]) {
    await assert.rejects(store.list(filter), { statusCode: 400 });
  }
});
