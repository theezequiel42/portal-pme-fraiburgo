import test from "node:test";
import assert from "node:assert/strict";
import {
  connectionString,
  postgresFixture,
  schema,
} from "./postgres-fixture.mjs";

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
const old = "a0000000-0000-4000-8000-000000000001";
const recent = "a0000000-0000-4000-8000-000000000002";
const deleted = "a0000000-0000-4000-8000-000000000003";
const row = [
  "Não registrada (formato anterior)",
  "Grupo",
  "Objetivo",
  "Geral",
  "",
  "Problema",
  "=1+1\r\n Ação pública ",
  "",
  old,
];
const fixture = () => ({
  rows: [headers, row, ["2026-12-04 08:00:00", ...row.slice(1, -1), recent]],
  blocked: [deleted],
});
const importer = () => import("../scripts/neon-import.mjs");

test("snapshot keeps literal cells, dates and protocol tombstones", async () => {
  const { convert } = await importer();
  const { contributions, blocked } = convert(fixture());
  assert.equal(contributions[0].proposal, row[6]);
  assert.equal(contributions[0].received_at, null);
  assert.equal(contributions[1].received_at, "2026-12-04T11:00:00.000Z");
  assert.deepEqual(blocked, [deleted]);
});

test("snapshot rejects wrong headers, impossible dates and protocol collisions", async () => {
  const { convert } = await importer();
  for (const snapshot of [
    { ...fixture(), rows: [["wrong", ...headers.slice(1)], row] },
    { ...fixture(), rows: [headers, row, row] },
    { ...fixture(), rows: [headers, ["2026-02-30 08:00:00", ...row.slice(1)]] },
    { ...fixture(), blocked: [old] },
    { ...fixture(), blocked: [deleted, deleted] },
  ])
    assert.throws(() => convert(snapshot), /Snapshot inválido/);
});

test(
  "import is atomic, guarded against nonempty destinations, and independently verifiable",
  { skip: !connectionString },
  async (t) => {
    const pool = await postgresFixture(t);
    await schema(pool);
    const { convert, importSnapshot, verifySnapshot } = await importer();
    const snapshot = convert(fixture());
    const client = await pool.connect();
    try {
      const invalid = structuredClone(snapshot);
      invalid.blocked.push("not-a-uuid");
      await assert.rejects(importSnapshot(client, invalid, "pme_test"), {
        code: "22P02",
      });
      assert.equal(
        (await client.query("SELECT 1 FROM pme.contributions")).rowCount,
        0,
      );
      assert.deepEqual(await importSnapshot(client, snapshot, "pme_test"), {
        contributions: 2,
        blocked: 1,
      });
      assert.deepEqual(await verifySnapshot(client, snapshot, "pme_test"), {
        contributions: 2,
        blocked: 1,
      });
      await assert.rejects(
        importSnapshot(client, snapshot, "pme_test"),
        /Destino não vazio/,
      );
      const changed = structuredClone(snapshot);
      changed.contributions[0].proposal += "!";
      await assert.rejects(
        verifySnapshot(client, changed, "pme_test"),
        /Divergência/,
      );
      assert.deepEqual(await verifySnapshot(client, snapshot, "pme_test"), {
        contributions: 2,
        blocked: 1,
      });
    } finally {
      client.release();
    }
  },
);
