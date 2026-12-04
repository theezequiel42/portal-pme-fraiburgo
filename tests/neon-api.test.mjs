import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHandlers } from "../server/contributions.mjs";
import { contextFor } from "../src/domain.js";

const catalog = JSON.parse(
  await readFile(new URL("../data/pne-catalog.json", import.meta.url)),
);
export const payload = () => ({
  requestId: "a0000000-0000-4000-8000-000000000001",
  context: contextFor(catalog, "1", 1, "Geral", ""),
  problem: "",
  proposal: "=1+1\nAção pública",
  justification: "",
  website: "",
});
const dsn =
  "postgresql://fixture:fixture@fixture.invalid/pme?sslmode=verify-full";
export const env = {
  VERCEL_ENV: "production",
  COLLECTION_ENABLED: "true",
  COLLECTION_ORIGIN: "https://portal.example",
  PME_DATABASE_URL: dsn,
};

export async function call(handler, body, method = "POST") {
  const req = {
    method,
    body,
    headers: {
      origin: env.COLLECTION_ORIGIN,
      "content-type": "application/json",
    },
  };
  const res = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(text) {
      this.body = JSON.parse(text);
    },
  };
  await handler(req, res);
  return res;
}

test("readiness gives a temporary 503 then recovers", async () => {
  let checks = 0;
  const { collection } = createHandlers({
    env,
    connectStore: (url) => {
      assert.equal(url, dsn);
      return {
        ready: async () => {
          if (++checks === 2) throw new Error(dsn);
        },
      };
    },
  });
  assert.equal((await call(collection)).statusCode, 405);
  assert.equal(checks, 0);
  assert.deepEqual((await call(collection, undefined, "GET")).body, {
    enabled: true,
  });
  const failure = await call(collection, undefined, "GET");
  assert.equal(failure.statusCode, 503);
  assert.equal(failure.headers["Cache-Control"], "no-store");
  assert.deepEqual(failure.body, { enabled: false });
  assert.deepEqual((await call(collection, undefined, "GET")).body, {
    enabled: true,
  });
});

test("never opens with an insecure or ambiguous DSN", async () => {
  for (const PME_DATABASE_URL of [
    "",
    dsn.replace("verify-full", "require"),
    dsn + "&sslmode=disable",
    dsn + "&sslrootcert=other",
    dsn.replace("/pme?", "/other?"),
    "https://fixture.invalid/pme?sslmode=verify-full",
  ]) {
    const { collection } = createHandlers({
      env: { ...env, PME_DATABASE_URL },
      connectStore() {
        assert.fail("must stay closed");
      },
    });
    assert.deepEqual((await call(collection, undefined, "GET")).body, {
      enabled: false,
    });
  }
});

test("only a confirmed record issues its original receipt", async () => {
  for (const [outcome, code] of [
    ["recorded", 200],
    ["conflict", 409],
    ["blocked", 409],
    [undefined, 503],
    [new Error(dsn), 503],
  ]) {
    const { contributions } = createHandlers({
      env,
      connectStore: () => ({
        record: async (body) => {
          assert.deepEqual(body, payload());
          if (outcome instanceof Error) throw outcome;
          return outcome;
        },
      }),
    });
    const result = await call(contributions, payload());
    assert.equal(result.statusCode, code);
    if (code === 200)
      assert.deepEqual(result.body, {
        receipt: payload().requestId,
        status: "recorded",
      });
    else {
      assert.equal(result.body.receipt, undefined);
      assert.doesNotMatch(JSON.stringify(result.body), /fixture|Ação pública/);
    }
  }
});
