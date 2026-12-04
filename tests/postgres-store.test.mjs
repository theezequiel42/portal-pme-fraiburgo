import test from "node:test";
import assert from "node:assert/strict";
import {
  connectionString,
  postgresFixture,
  schema,
} from "./postgres-fixture.mjs";

const body = {
  requestId: "a0000000-0000-4000-8000-000000000001",
  context: { group: "g", objective: "o", mode: "Geral", strategy: "" },
  problem: "",
  proposal: "=1+1\nAção pública",
  justification: "",
};

const local = (name, fn) =>
  test(name, { skip: !connectionString }, async (t) => {
    const pool = await postgresFixture(t);
    await schema(pool);
    const { createPostgresStore } =
      await import("../server/postgres-store.mjs");
    await fn(pool, createPostgresStore, t);
  });

local(
  "concurrent stores give the same receipt and preserve the original data",
  async (pool, store, t) => {
    const other = await postgresFixture(t);
    const first = store(pool.query.bind(pool));
    const second = store(other.query.bind(other));
    assert.deepEqual(
      await Promise.all([first.record(body), second.record(body)]),
      ["recorded", "recorded"],
    );
    assert.equal(
      await second.record({ ...body, proposal: "outro" }),
      "conflict",
    );
    const { rows } = await other.query(
      "SELECT proposal, received_at IS NOT NULL AS dated FROM pme.contributions",
    );
    assert.deepEqual(rows, [{ proposal: body.proposal, dated: true }]);
  },
);

local(
  "uncertain INSERT is reconciled without repeating a write",
  async (pool, store) => {
    let inserts = 0;
    const lostReply = store(async (sql, params) => {
      if (!sql.startsWith("INSERT")) return pool.query(sql, params);
      inserts++;
      await pool.query(sql, params);
      throw new Error("lost response");
    });
    assert.equal(await lostReply.record(body), "recorded");
    assert.equal(inserts, 1);
  },
);

local(
  "readback failure never confirms a receipt and later retry finds the row",
  async (pool, store) => {
    const noReadback = store(async (sql, params) => {
      if (!sql.startsWith("INSERT")) throw new Error("unreadable");
      return pool.query(sql, params);
    });
    await assert.rejects(noReadback.record(body), /unreadable/);
    assert.equal(await store(pool.query.bind(pool)).record(body), "recorded");
    assert.equal(
      (await pool.query("SELECT 1 FROM pme.contributions")).rowCount,
      1,
    );
  },
);

local(
  "blocked UUID stays absent; readiness fails when a required table is missing",
  async (pool, store) => {
    const repo = store(pool.query.bind(pool));
    await repo.ready();
    await pool.query("INSERT INTO pme.blocked_protocols VALUES ($1)", [
      body.requestId,
    ]);
    assert.equal(await repo.record(body), "blocked");
    assert.equal(
      (await pool.query("SELECT 1 FROM pme.contributions")).rowCount,
      0,
    );
    await pool.query("DROP TABLE pme.blocked_protocols");
    await assert.rejects(repo.ready(), { code: "42P01" });
  },
);
