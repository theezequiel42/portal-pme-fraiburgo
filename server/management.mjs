import pg from "pg";
import {
  issueSession, MAX_PASSWORD_BYTES, parseVerifier, readSessionCookie,
  SESSION_COOKIE_NAME, SESSION_MAX_AGE, verifyPassword, verifySession,
} from "./management-auth.mjs";
import { createManagementStore, validManagementFilter } from "./management-store.mjs";
import { createLoginLimiter, loginKey } from "./management-limiter.mjs";
import { listPage, loginPage, messagePage } from "./management-view.mjs";
import { contributionsWorkbook, xlsxContentType } from "./management-xlsx.mjs";

const host = "portal-pme.vercel.app";
const origin = `https://${host}`;
const maxBody = 4096;
const maxExportFileBytes = 4000000;
const authError = "Não foi possível acessar a gestão.";
const readError = "Não foi possível consultar as contribuições.";

function connectionUrl(value, role) {
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.username !== role ||
      !url.password || !/^[a-z0-9-]+-pooler\.(?:[a-z0-9-]+\.)*neon\.tech$/.test(url.hostname) ||
      url.pathname !== "/pme" || url.href.includes("#") || url.search !== "?sslmode=verify-full") throw new Error("Invalid database configuration");
  return url;
}

function configuration(env) {
  const verifierValue = env.PME_ADMIN_PASSWORD_HASH;
  const verifier = parseVerifier(verifierValue);
  if (env.VERCEL_ENV !== "production" || !verifier ||
      !/^[a-f0-9]{64}$/i.test(env.PME_ADMIN_SESSION_KEY ?? "") || env.PME_ADMIN_SESSION_KEY.length !== 64) return null;
  try {
    const reader = connectionUrl(env.PME_ADMIN_DATABASE_URL, "pme_reader");
    const limiter = connectionUrl(env.PME_ADMIN_LIMITER_DATABASE_URL, "pme_login_limiter");
    if (reader.host !== limiter.host) return null;
    return { verifier, verifierValue, key: Buffer.from(env.PME_ADMIN_SESSION_KEY, "hex"), databaseUrl: reader.href, limiterUrl: limiter.href };
  } catch {
    return null;
  }
}

class InvalidForm extends Error {
  constructor(status = 400) {
    super("Formulário inválido");
    this.status = status;
  }
}

async function readForm(req) {
  const media = req.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (media !== "application/x-www-form-urlencoded") throw new InvalidForm();
  if (Number(req.headers["content-length"]) > maxBody) throw new InvalidForm(413);
  let length = 0;
  const chunks = [];
  // Read bytes directly: the adapter's lazy req.body may lose duplicates.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > maxBody) {
      req.resume();
      throw new InvalidForm(413);
    }
    chunks.push(bytes);
  }
  const fields = new Map();
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, length));
    const decode = (value) => decodeURIComponent(value.replace(/\+/g, " "));
    for (const pair of text.split("&")) {
      const equal = pair.indexOf("=");
      if (equal < 1) throw new InvalidForm();
      const key = decode(pair.slice(0, equal));
      if (fields.has(key)) throw new InvalidForm();
      fields.set(key, decode(pair.slice(equal + 1)));
    }
  } catch {
    throw new InvalidForm();
  }
  const action = fields.get("action");
  const username = fields.get("username");
  const password = fields.get("password");
  if (action === "logout" && fields.size === 1) return { action };
  if (action !== "login" || fields.size !== 3 || !username || !password ||
      Buffer.byteLength(username) > 128 || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) throw new InvalidForm();
  return { action, username, password };
}

function filters(params) {
  if (params.size > 1) return null;
  if (!params.size) return { page: 1, protocol: null };
  if (params.has("page")) {
    const raw = params.get("page");
    const filter = { page: Number(raw), protocol: null };
    return /^[1-9][0-9]{0,3}$/.test(raw) && String(filter.page) === raw && validManagementFilter(filter) ? filter : null;
  }
  const filter = { page: 1, protocol: params.get("protocol") };
  return filter.protocol !== null && validManagementFilter(filter) ? filter : null;
}

function response(res, status, body, headers) {
  res.writeHead(status, {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Type": "text/html; charset=utf-8",
    "Vary": "Cookie",
    ...headers,
  });
  res.end(body);
}

function redirect(res, token, age) {
  return response(res, 303, undefined, {
    Location: "/gestao",
    "Set-Cookie": `${SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`,
  });
}

function pooledQuery(connectionString, idleMessage) {
  const pool = new pg.Pool({ connectionString, max: 2, connectionTimeoutMillis: 4000 });
  pool.on("error", () => console.error(idleMessage));
  return pool.query.bind(pool);
}

export function createManagementHandler({ env = process.env, list, exportRows, limit, clock = Date.now } = {}) {
  const config = configuration(env);
  let store;
  let limiter = limit;
  let pendingLogins = 0;
  function reader() {
    store ??= createManagementStore(pooledQuery(config.databaseUrl, "pme_management_db_idle_error"));
    return store;
  }

  async function download(res) {
    try {
      const records = await (exportRows ? exportRows() : reader().exportRows());
      const file = records === null ? null : contributionsWorkbook(records);
      if (file === null || file.length > maxExportFileBytes) {
        return response(res, 413, messagePage("A exportação excede o limite do portal. Solicite a exportação à equipe técnica."));
      }
      return response(res, 200, file, {
        "Content-Type": xlsxContentType,
        "Content-Disposition": 'attachment; filename="contribuicoes-pme-fraiburgo.xlsx"',
      });
    } catch {
      console.error("pme_management_export_failed");
      return response(res, 503, messagePage("Não foi possível exportar as contribuições."));
    }
  }

  return async function handler(req, res) {
    if (!config || req.headers.host !== host) return response(res, 404, messagePage("Página não encontrada."));
    if (req.method === "POST") {
      if (req.headers.origin !== origin) return response(res, 403, messagePage("Origem não autorizada."));
      try {
        const { action, username, password } = await readForm(req);
        if (action === "logout") return redirect(res, "", 0);
        if (pendingLogins >= 2) return response(res, 503, loginPage(authError));
        pendingLogins += 1;
        let valid;
        try {
          const ipKey = loginKey(req, config.key);
          if (!ipKey) return response(res, 503, loginPage(authError));
          limiter ??= createLoginLimiter(pooledQuery(config.limiterUrl, "pme_management_limiter_idle_error"));
          const retry = await limiter(ipKey);
          if (!Number.isInteger(retry) || retry < 0 || retry > 60) throw new Error("Invalid limiter reply");
          if (retry) return response(res, 429, loginPage("Muitas tentativas. Aguarde antes de tentar novamente."), { "Retry-After": String(retry) });
          valid = await verifyPassword(password, config.verifier);
        } catch {
          console.error("pme_management_login_unavailable");
          return response(res, 503, loginPage(authError));
        } finally {
          pendingLogins -= 1;
        }
        if (!valid || username !== "admin") return response(res, 401, loginPage("Usuário ou senha inválidos."));
        return redirect(res, issueSession(config.key, config.verifierValue, Math.floor(clock() / 1000)), SESSION_MAX_AGE);
      } catch (error) {
        if (error instanceof InvalidForm) return response(res, error.status, loginPage(error.message));
        return response(res, 503, loginPage(authError));
      }
    }
    if (req.method !== "GET") return response(res, 405, messagePage("Método não permitido."), { Allow: "GET, POST" });
    if (!verifySession(readSessionCookie(req.headers.cookie), config.key, config.verifierValue, Math.floor(clock() / 1000))) {
      return response(res, 200, loginPage());
    }
    try {
      const params = new URL(req.url, origin).searchParams;
      if (params.has("export")) {
        if (params.size !== 1 || params.get("export") !== "xlsx") {
          return response(res, 400, messagePage("Exportação inválida."));
        }
        return download(res);
      }
      const filter = filters(params);
      if (!filter) return response(res, 400, messagePage("Filtro inválido."));
      const result = await (list ? list(filter) : reader().list(filter));
      return response(res, 200, listPage({ ...filter, ...result }));
    } catch {
      console.error("pme_management_db_read_failed");
      return response(res, 503, messagePage(readError));
    }
  };
}
