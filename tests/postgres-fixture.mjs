import { readFile } from "node:fs/promises";
import pg from "pg";

export const connectionString = process.env.PME_TEST_DATABASE_URL;

export async function postgresFixture(t) {
  const url = new URL(connectionString);
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/pme_test" || !url.port)
    throw new Error("Use a disposable local pme_test database");
  const pool = new pg.Pool({ connectionString });
  t.after(() => pool.end());
  const {
    rows: [identity],
  } = await pool.query(`SELECT current_database() AS name,
    shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`);
  if (
    identity?.name !== "pme_test" ||
    !process.env.PME_TEST_DATABASE_MARKER ||
    identity.marker !== process.env.PME_TEST_DATABASE_MARKER
  )
    throw new Error("Disposable database marker is missing or incorrect");
  return pool;
}

export async function schema(pool) {
  await pool.query("DROP SCHEMA IF EXISTS pme CASCADE");
  await pool.query(
    await readFile(
      new URL("../db/001-contributions.sql", import.meta.url),
      "utf8",
    ),
  );
}
