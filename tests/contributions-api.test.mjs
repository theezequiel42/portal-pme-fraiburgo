import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { createHandlers } from "../server/contributions.mjs";
import { contextFor } from "../src/domain.js";
const catalog = JSON.parse(
  await readFile(new URL("../data/pne-catalog.json", import.meta.url)),
);
const payload = () => ({
  requestId: "a0000000-0000-4000-8000-000000000001",
  context: contextFor(catalog, "1", 1, "Geral", ""),
  problem: "",
  proposal: "=1+1\nAção pública",
  justification: "",
  website: "",
});

const env = {
  VERCEL_ENV: "production",
  COLLECTION_ENABLED: "true",
  COLLECTION_ORIGIN: "https://portal.example",
  PME_DATABASE_URL:
    "postgresql://fixture:fixture@fixture.invalid/pme?sslmode=verify-full",
};
function backend(options = {}) {
  return createHandlers({
    env,
    connectStore: () => ({
      ready: async () => {},
      record: async () => "recorded",
    }),
    ...options,
  });
}
async function call(handler, body, headers = {}, method = "POST") {
  const req = Readable.from(
    body === undefined
      ? []
      : [typeof body === "string" ? body : JSON.stringify(body)],
  );
  Object.assign(req, {
    method,
    headers: {
      origin: env.COLLECTION_ORIGIN,
      "content-type": "application/json",
      ...headers,
    },
  });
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
test("strategy context is accepted literally while edited legal text and cross-objective strategies are rejected", async () => {
  const handlers = backend();
  const body = {
    ...payload(),
    context: contextFor(
      catalog,
      "3 A",
      4,
      "Estratégia",
      catalog.objectives.find((o) => o.id === 4).strategies[0].id,
    ),
  };
  assert.equal((await call(handlers.contributions, body)).statusCode, 200);
  assert.equal(
    (
      await call(handlers.contributions, {
        ...body,
        context: {
          ...body.context,
          strategy: body.context.strategy + " edited",
        },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await call(handlers.contributions, {
        ...body,
        context: {
          ...body.context,
          strategy: contextFor(catalog, "1", 1, "Estratégia", "1.1.").strategy,
        },
      })
    ).statusCode,
    400,
  );
});
test("Vercel pre-parsed bodies enforce size and configuration stays closed in previews", async () => {
  const { contributions } = backend();
  const res = {
    setHeader() {},
    end(text) {
      this.body = JSON.parse(text);
    },
  };
  await contributions(
    {
      method: "POST",
      headers: {
        origin: env.COLLECTION_ORIGIN,
        "content-type": "application/json",
      },
      body: payload(),
    },
    res,
  );
  assert.equal(res.statusCode, 200);
  await contributions(
    {
      method: "POST",
      headers: {
        origin: env.COLLECTION_ORIGIN,
        "content-type": "application/json",
      },
      body: { ...payload(), problem: "x".repeat(33000) },
    },
    res,
  );
  assert.equal(res.statusCode, 413);
  assert.equal(
    (await call(contributions, payload(), { "content-length": "32769" }))
      .statusCode,
    413,
  );
  for (const change of [
    { VERCEL_ENV: "preview" },
    { VERCEL_ENV: "development" },
    { COLLECTION_ENABLED: "TRUE" },
    { COLLECTION_ORIGIN: "http://portal.example" },
    { COLLECTION_ORIGIN: "https://portal.example/path" },
    { PME_DATABASE_URL: "bad-url" },
  ]) {
    const handlers = backend({
      env: { ...env, ...change },
      connectStore: () => assert.fail("must stay closed"),
    });
    assert.deepEqual(
      (await call(handlers.collection, undefined, {}, "GET")).body,
      { enabled: false },
    );
  }
});

test("Vercel function entry points default to closed without configuration", async () => {
  for (const [path, method] of [
    ["../api/collection.js", "GET"],
    ["../api/contributions.js", "POST"],
  ]) {
    const { default: handler } = await import(path);
    const result = await call(handler, undefined, {}, method);
    assert.deepEqual(
      result.body,
      method === "GET"
        ? { enabled: false }
        : {
            error:
              "Não foi possível registrar. Preserve o mesmo identificador para tentar novamente.",
          },
    );
  }
});
test("request boundary rejects origin, methods, sizes, honeypot and noncanonical content before storage", async () => {
  let writes = 0;
  const { contributions } = backend({
    connectStore: () => ({
      async record() {
        writes++;
        throw Error("forbidden");
      },
    }),
  });
  for (const origin of [
    "",
    "https://evil.example",
    "null",
    env.COLLECTION_ORIGIN + "/",
  ])
    assert.equal(
      (await call(contributions, payload(), { origin })).statusCode,
      403,
    );
  assert.equal(
    (await call(contributions, payload(), { "sec-fetch-site": "cross-site" }))
      .statusCode,
    403,
  );
  assert.equal(
    (await call(contributions, payload(), {}, "GET")).statusCode,
    405,
  );
  assert.equal(
    (await call(contributions, payload(), { "content-type": "text/plain" }))
      .statusCode,
    415,
  );
  assert.equal((await call(contributions, "x".repeat(32769))).statusCode, 413);
  assert.equal((await call(contributions, "{")).statusCode, 400);
  const invalid = [
    { proposal: "" },
    { proposal: "   " },
    { proposal: "a".repeat(8001) },
    { problem: "a".repeat(4001) },
    { justification: "a".repeat(4001) },
    { website: "bot" },
    { requestId: "not-a-uuid" },
    { extra: true },
    { context: { ...payload().context, group: "1" } },
    { context: { ...payload().context, strategy: "unused" } },
    { context: { ...payload().context, objective: "Objetivo 19" } },
    { proposal: null },
  ];
  for (const change of invalid)
    assert.equal(
      (await call(contributions, { ...payload(), ...change })).statusCode,
      400,
    );
  assert.equal(writes, 0);
});
