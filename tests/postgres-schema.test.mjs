import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  connectionString,
  postgresFixture,
  schema,
} from "./postgres-fixture.mjs";

test(
  "schema requires unique contribution UUIDs and stores blocked protocols",
  { skip: !connectionString },
  async (t) => {
    const pool = await postgresFixture(t);
    await schema(pool);
    const {
      rows: [tables],
    } = await pool.query(
      "SELECT to_regclass('pme.contributions') AS contributions, to_regclass('pme.blocked_protocols') AS blocked",
    );
    assert.deepEqual(tables, {
      contributions: "pme.contributions",
      blocked: "pme.blocked_protocols",
    });
    const insert = () =>
      pool.query(`INSERT INTO pme.contributions
    (request_id, group_label, objective, mode, strategy, problem, proposal, justification)
    VALUES ('a0000000-0000-4000-8000-000000000001','g','o','Geral','','','texto','')`);
    await insert();
    await assert.rejects(insert, { code: "23505" });
  },
);

test(
  "runtime role reads and inserts but cannot modify stored rows",
  { skip: !connectionString },
  async (t) => {
    const pool = await postgresFixture(t);
    await schema(pool);
    const client = await pool.connect();
    try {
      await client.query("CREATE ROLE pme_writer NOLOGIN");
      await client.query(
        await readFile(
          new URL("../db/002-writer.sql", import.meta.url),
          "utf8",
        ),
      );
      await client.query("SET ROLE pme_writer");
      const { createPostgresStore } =
        await import("../server/postgres-store.mjs");
      const store = createPostgresStore(client.query.bind(client));
      await store.ready();
      assert.equal(
        await store.record({
          requestId: "b0000000-0000-4000-8000-000000000001",
          context: { group: "g", objective: "o", mode: "Geral", strategy: "" },
          problem: "",
          proposal: "teste",
          justification: "",
        }),
        "recorded",
      );
      await assert.rejects(client.query("DELETE FROM pme.contributions"), {
        code: "42501",
      });
      await assert.rejects(
        client.query("UPDATE pme.contributions SET proposal = 'outro'"),
        { code: "42501" },
      );
    } finally {
      try {
        await client.query(
          "RESET ROLE; DROP OWNED BY pme_writer; DROP ROLE pme_writer",
        );
      } finally {
        client.release();
      }
    }
  },
);
