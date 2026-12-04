import { readFileSync } from "node:fs";
import pg from "pg";
import { groups, contextFor } from "../src/domain.js";
import { createPostgresStore } from "./postgres-store.mjs";
const catalog = JSON.parse(
  readFileSync(new URL("../data/pne-catalog.json", import.meta.url)),
);
const contexts = new Set(
  groups.flatMap((g) =>
    g.objectives.flatMap((id) => {
      const objective = catalog.objectives.find((o) => o.id === id);
      return [
        contextFor(catalog, g.id, id, "Geral", ""),
        ...objective.strategies.map((s) =>
          contextFor(catalog, g.id, id, "Estratégia", s.id),
        ),
      ].map((c) => JSON.stringify(Object.values(c)));
    }),
  ),
);
class RequestError extends Error {
  constructor(status) {
    super("Request rejected");
    this.status = status;
  }
}
function validate(body) {
  const keys = [
    "requestId",
    "context",
    "problem",
    "proposal",
    "justification",
    "website",
  ];
  if (
    !body ||
    typeof body !== "object" ||
    Object.keys(body).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(body, k))
  )
    throw new RequestError(400);
  if (
    typeof body.requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      body.requestId,
    )
  )
    throw new RequestError(400);
  const c = body.context;
  if (
    !c ||
    Object.keys(c).length !== 4 ||
    !["group", "objective", "mode", "strategy"].every(
      (k) => typeof c[k] === "string",
    ) ||
    !contexts.has(JSON.stringify([c.group, c.objective, c.mode, c.strategy]))
  )
    throw new RequestError(400);
  for (const [key, limit] of [
    ["problem", 4000],
    ["proposal", 8000],
    ["justification", 4000],
  ])
    if (
      typeof body[key] !== "string" ||
      body[key].length > limit ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body[key])
    )
      throw new RequestError(400);
  if (!body.proposal.trim() || body.website !== "") throw new RequestError(400);
  return body;
}
async function parseBody(req) {
  const declared = req.headers["content-length"];
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > 32768))
    throw new RequestError(413);
  // Vercel may already have parsed JSON; enforce the same byte limit there.
  if (req.body !== undefined) {
    const raw = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : typeof req.body === "string"
        ? req.body
        : JSON.stringify(req.body);
    if (Buffer.byteLength(raw) > 32768) throw new RequestError(413);
    try {
      return validate(JSON.parse(raw));
    } catch (e) {
      throw e instanceof RequestError ? e : new RequestError(400);
    }
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > 32768) throw new RequestError(413);
    chunks.push(Buffer.from(chunk));
  }
  try {
    return validate(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch (e) {
    throw e instanceof RequestError ? e : new RequestError(400);
  }
}

function configuration(env) {
  try {
    if (env.COLLECTION_ENABLED !== "true" || env.VERCEL_ENV !== "production")
      return null;
    const origin = new URL(env.COLLECTION_ORIGIN);
    if (origin.protocol !== "https:" || origin.origin !== env.COLLECTION_ORIGIN)
      return null;
    const url = new URL(env.PME_DATABASE_URL);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname ||
      !url.username ||
      !url.password ||
      url.pathname !== "/pme" ||
      url.hash ||
      url.searchParams.size !== 1 ||
      url.searchParams.get("sslmode") !== "verify-full"
    )
      return null;
    return { origin: origin.origin, databaseUrl: url.href };
  } catch {
    return null;
  }
}
function connect(databaseUrl) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 2,
    connectionTimeoutMillis: 4000,
    idleTimeoutMillis: 10000,
    query_timeout: 5000,
    enableChannelBinding: true,
  });
  pool.on("error", () => console.error("pme_db_idle_error"));
  return createPostgresStore((text, params) => pool.query(text, params));
}
function reply(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}
export function createHandlers({
  env = process.env,
  connectStore = connect,
} = {}) {
  const config = configuration(env);
  const store = config ? connectStore(config.databaseUrl) : null;
  return {
    async collection(req, res) {
      if (req.method !== "GET")
        return reply(res, 405, { error: "Método não permitido." });
      if (!store) return reply(res, 200, { enabled: false });
      try {
        await store.ready();
        return reply(res, 200, { enabled: true });
      } catch {
        console.error("pme_db_readiness_failed");
        return reply(res, 503, { enabled: false });
      }
    },
    async contributions(req, res) {
      try {
        if (!config) throw new RequestError(503);
        if (req.method !== "POST") throw new RequestError(405);
        if (
          req.headers.origin !== config.origin ||
          (req.headers["sec-fetch-site"] &&
            req.headers["sec-fetch-site"] !== "same-origin")
        )
          throw new RequestError(403);
        if (
          !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
            req.headers["content-type"] || "",
          )
        )
          throw new RequestError(415);
        const body = await parseBody(req);
        let outcome;
        try {
          outcome = await store.record(body);
        } catch {
          console.error("pme_db_record_unconfirmed");
          throw new RequestError(503);
        }
        if (outcome === "conflict" || outcome === "blocked")
          throw new RequestError(409);
        if (outcome !== "recorded") throw new RequestError(503);
        reply(res, 200, { receipt: body.requestId, status: "recorded" });
      } catch (error) {
        reply(res, error instanceof RequestError ? error.status : 503, {
          error:
            "Não foi possível registrar. Preserve o mesmo identificador para tentar novamente.",
        });
      }
    },
  };
}
