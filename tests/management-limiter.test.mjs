import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { connectionString, postgresFixture, schema } from "./postgres-fixture.mjs";

const attempt = "SELECT pme_auth.consume_login_attempt($1) AS retry_after";

test("limitador compartilha cinco admissões atômicas e isola permissões", { skip: !connectionString }, async (t) => {
  const url = new URL(connectionString);
  assert.equal(url.search, "?sslmode=verify-full");
  const pool = await postgresFixture(t);
  await schema(pool);
  const migration = new URL("../db/004-login-limiter.sql", import.meta.url);
  const owner = await pool.connect();
  const created = [];
  try {
    for (const name of ["pme_login_limiter", "pme_reader"]) {
      await owner.query(`CREATE ROLE ${name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
      created.push(name);
    }
    await owner.query(await readFile(migration, "utf8"));
    assert.equal((await owner.query("SELECT to_regprocedure('pme_auth.consume_login_attempt(text)') IS NOT NULL AS ready")).rows[0].ready, true);
    await owner.query("SET ROLE pme_reader");
    await assert.rejects(owner.query(attempt, ["a".repeat(64)]), { code: "42501" });
    await owner.query("RESET ROLE");
    await owner.query(`INSERT INTO pme_auth.login_attempts
      SELECT key, statement_timestamp() - interval '2 minutes', 5
      FROM unnest($1::text[]) AS key`, [["a".repeat(64), "c".repeat(64)]]);
    const clients = await Promise.all(Array.from({ length: 8 }, () => pool.connect()));
    try {
      await Promise.all(clients.map((client) => client.query("SET ROLE pme_login_limiter")));
      const results = await Promise.all(clients.map((client) => client.query(attempt, ["a".repeat(64)])));
      const retry = results.map(({ rows }) => rows[0].retry_after);
      assert.equal(retry.filter((value) => value === 0).length, 5);
      assert.equal(retry.filter((value) => value >= 1 && value <= 60).length, 3);
      assert.equal((await clients[0].query(attempt, ["b".repeat(64)])).rows[0].retry_after, 0);
      await assert.rejects(clients[0].query(attempt, ["invalid"]), { code: "22023" });
      await assert.rejects(clients[0].query("SELECT * FROM pme_auth.login_attempts"), { code: "42501" });
      await assert.rejects(clients[0].query("SELECT * FROM pme.contributions"), { code: "42501" });
      await assert.rejects(clients[0].query("DELETE FROM pme_auth.login_attempts"), { code: "42501" });
      assert.equal((await owner.query("SELECT count(*)::int AS expired FROM pme_auth.login_attempts WHERE window_start < statement_timestamp() - interval '60 seconds'")).rows[0].expired, 0);
    } finally {
      for (const client of clients) {
        await client.query("RESET ROLE");
        client.release();
      }
    }
  } finally {
    try {
      await owner.query("ROLLBACK; RESET ROLE; DROP SCHEMA IF EXISTS pme_auth CASCADE");
      for (const name of created) await owner.query(`DROP OWNED BY ${name}; DROP ROLE ${name}`);
    } finally {
      owner.release();
    }
  }
});