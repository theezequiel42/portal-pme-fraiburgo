import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { createServer, request } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { createManagementHandler } from "../server/management.mjs";

const host = "portal-pme.vercel.app";
const origin = `https://${host}`;
const password = "palavras sintéticas para o teste";
const salt = Buffer.alloc(16, 3);
const verifier = `scrypt-v1:${salt.toString("hex")}:${scryptSync(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 ** 2 }).toString("hex")}`;
const env = {
  VERCEL_ENV: "production",
  PME_ADMIN_PASSWORD_HASH: verifier,
  PME_ADMIN_SESSION_KEY: "ab".repeat(32),
  PME_ADMIN_DATABASE_URL: "postgresql://pme_reader:fixture@ep-fixture-pooler.example.neon.tech/pme?sslmode=verify-full",
  PME_ADMIN_LIMITER_DATABASE_URL: "postgresql://pme_login_limiter:fixture@ep-fixture-pooler.example.neon.tech/pme?sslmode=verify-full",
};
const fixture = {
  request_id: "12345678-abcd-4321-9876-123456789abc",
  received_at: null,
  group_label: "Educação",
  objective: "Objetivo 1",
  mode: "Geral",
  strategy: "",
  problem: 'Texto "literal"',
  proposal: "<script>alert(1)</script>\nSegunda linha",
  justification: "A & B",
};

async function setup(t, options = {}) {
  const handler = createManagementHandler({ env, limit: async () => 0, list: () => { throw Error("unexpected query"); }, ...options });
  const server = createServer((req, res) => {
    Object.defineProperty(req, "body", { get() { assert.fail("Must not read the adapter's lazy parser"); } });
    return handler(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (path, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: server.address().port, path, method, headers: { host, "x-vercel-forwarded-for": "192.0.2.1", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => { chunks.push(chunk); });
      res.on("end", () => {
        const bytes = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, bytes, text: bytes.toString("utf8") });
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    if (Array.isArray(body)) for (const chunk of body) req.write(chunk);
    req.end(Array.isArray(body) ? undefined : body);
  });
}
const post = (send, body, headers = {}, path = "/gestao") => send(path, {
  method: "POST", body, headers: { origin, "content-type": "application/x-www-form-urlencoded; charset=UTF-8", ...headers },
});
const login = (send, username = "admin", secret = password) =>
  post(send, new URLSearchParams({ action: "login", username, password: secret }).toString());
const cookieOf = ({ headers }) => headers["set-cookie"][0].split(";")[0];

test("GET anônimo não consulta o banco", async (t) => {
  const send = await setup(t);
  for (const path of ["/gestao", "/api/gestao", "/gestao?page=bad"]) {
    const res = await send(path);
    assert.equal(res.status, 200);
    assert.match(res.text, /name="password"/);
    assert.equal(res.headers["set-cookie"], undefined);
    assert.match(res.headers["cache-control"], /no-store/);
    assert.equal(res.headers["x-robots-tag"], "noindex, nofollow");
    assert.equal(res.headers.vary, "Cookie");
    assert.doesNotMatch(res.text, /Segunda linha/);
  }
});

test("preview, configuração inválida e host alternativo ficam fechados", async (t) => {
  const send = await setup(t);
  assert.equal((await send("/api/gestao", { headers: { host: "preview.example", "x-forwarded-host": host } })).status, 404);
  for (const patch of [
    { VERCEL_ENV: "preview" }, { PME_ADMIN_SESSION_KEY: "invalid" }, { PME_ADMIN_PASSWORD_HASH: "invalid" },
    { PME_ADMIN_DATABASE_URL: env.PME_ADMIN_DATABASE_URL.replace("pme_reader", "pme_writer") },
    { PME_ADMIN_DATABASE_URL: `${env.PME_ADMIN_DATABASE_URL}&channel_binding=require` },
    { PME_ADMIN_LIMITER_DATABASE_URL: "" },
    { PME_ADMIN_LIMITER_DATABASE_URL: env.PME_ADMIN_DATABASE_URL },
  ]) {
    const closed = await setup(t, { env: { ...env, ...patch } });
    assert.equal((await closed("/gestao")).status, 404);
  }
  const method = await send("/gestao", { method: "PUT" });
  assert.equal(method.status, 405);
  assert.equal(method.headers.allow, "GET, POST");
});

test("POST de origem diferente é recusado", async (t) => {
  const send = await setup(t);
  for (const source of ["https://outro.example", "null", ""]) {
    assert.equal((await post(send, "action=logout", { origin: source }, "/api/gestao")).status, 403);
  }
  assert.equal((await send("/gestao", { method: "POST" })).status, 403);
});

test("login válido emite cookie e logout expira", async (t) => {
  const send = await setup(t);
  const authenticated = await login(send);
  assert.equal(authenticated.status, 303);
  assert.equal(authenticated.headers.location, "/gestao");
  assert.match(authenticated.headers["set-cookie"][0], /^__Host-pme_admin=.+; Path=\/; Max-Age=1800; Secure; HttpOnly; SameSite=Strict$/);
  const out = await post(send, "action=logout", { cookie: cookieOf(authenticated) });
  assert.equal(out.status, 303);
  assert.equal(out.headers.location, "/gestao");
  assert.match(out.headers["set-cookie"][0], /^__Host-pme_admin=; Path=\/; Max-Age=0; Secure; HttpOnly; SameSite=Strict$/);
});

test("login inválido não distingue usuário de senha", async (t) => {
  const send = await setup(t);
  const wrongUser = await login(send, "visitante");
  const wrongPassword = await login(send, "admin", "outra frase sintética");
  assert.equal(wrongUser.status, 401);
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongUser.text, wrongPassword.text);
  assert.match(wrongUser.text, /Usuário ou senha inválidos/);
  assert.equal(wrongUser.headers["set-cookie"], undefined);
});

test("login compartilha limite entre rotas, sem confiar em outros headers", async (t) => {
  const keys = [];
  const send = await setup(t, { limit: async (key) => { keys.push(key); return keys.length > 5 ? 23 : 0; } });
  const body = "action=login&username=admin&password=fixture-invalida";
  for (let i = 0; i < 6; i++) {
    const headers = { "x-forwarded-for": `192.0.2.${i + 2}`, "x-vercel-forwarded-for": i === 5 ? "::ffff:192.0.2.1" : "192.0.2.1" };
    const res = await post(send, body, headers, i % 2 ? "/api/gestao" : "/gestao");
    assert.equal(res.status, i === 5 ? 429 : 401);
    assert.equal(res.headers["retry-after"], i === 5 ? "23" : undefined);
    assert.equal(res.headers["set-cookie"], undefined);
  }
  assert.equal(new Set(keys).size, 1);
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  for (const ip of ["", "192.0.2.1, 192.0.2.2", "fe80::1%eth0"]) {
    assert.equal((await post(send, body, { "x-vercel-forwarded-for": ip })).status, 503);
  }
  assert.equal((await post(send, "action=logout", { "x-vercel-forwarded-for": "" })).status, 303);
  assert.equal(keys.length, 6);
});

test("falha do limitador fecha login sem expor o erro", async (t) => {
  const send = await setup(t, { limit: async () => { throw new Error("falha privada fixture"); } });
  const res = await login(send);
  assert.equal(res.status, 503);
  assert.equal(res.headers["set-cookie"], undefined);
  assert.doesNotMatch(res.text, /falha privada fixture/);
});

test("limite de corpo e formato", async (t) => {
  const send = await setup(t);
  for (const body of ["action=login&action=logout", "action=logout&extra=1", "action=inexistente", "action=login&username=admin", "action=logout%XX", "action=%C0%80"]) {
    assert.equal((await post(send, body)).status, 400);
  }
  assert.equal((await post(send, "action=logout", { "content-type": "application/json" })).status, 400);
  assert.equal((await post(send, "x".repeat(4097))).status, 413);
  assert.equal((await post(send, ["x".repeat(3000), "x".repeat(1097)])).status, 413);
});

test("sessão válida lista registros escapados", async (t) => {
  const filters = [];
  const send = await setup(t, { list: async (filter) => {
    filters.push(filter);
    return { records: filter.page === 3 ? [] : [fixture], hasNext: filter.page < 2 && !filter.protocol,
      total: filter.protocol ? 1 : 21 };
  } });
  const cookie = cookieOf(await login(send));
  const read = (query) => send(`/gestao${query}`, { headers: { cookie } });
  const first = await read("");
  assert.equal(first.status, 200);
  assert.match(first.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;\nSegunda linha/);
  assert.match(first.text, /A &amp; B/);
  assert.match(first.text, /Texto &quot;literal&quot;/);
  assert.match(first.text, /Não registrada/);
  assert.match(first.text, /Educação/);
  assert.match(first.text, /href="\/gestao\?page=2">Próxima/);
  assert.doesNotMatch(first.text, /<script|>Anterior/);
  const last = await read("?page=2");
  assert.match(last.text, /href="\/gestao\?page=1">Anterior/);
  assert.doesNotMatch(last.text, />Próxima/);
  assert.match((await read("?page=3")).text, /Nenhuma contribuição nesta página/);
  assert.equal((await read(`?protocol=${fixture.request_id}`)).status, 200);
  assert.deepEqual(filters, [{ page: 1, protocol: null }, { page: 2, protocol: null }, { page: 3, protocol: null }, { page: 1, protocol: fixture.request_id }]);
  assert.doesNotMatch((await send("/api/gestao")).text, /Segunda linha/);
});

test("sessão expirada e filtro inválido nunca consultam", async (t) => {
  let now = 1_790_000_000_000;
  const send = await setup(t, { clock: () => now });
  const cookie = cookieOf(await login(send));
  for (const query of ["page=0", "page=1001", "page=1&page=2", "protocol=invalido", "protocol=", "extra=x", `page=1&protocol=${fixture.request_id}`]) {
    assert.equal((await send(`/gestao?${query}`, { headers: { cookie } })).status, 400);
  }
  now += 30 * 60 * 1000;
  const expired = await send("/gestao", { headers: { cookie } });
  assert.equal(expired.status, 200);
  assert.match(expired.text, /name="password"/);
});

test("falha do Neon não vaza detalhes", async (t) => {
  const send = await setup(t, { list: async () => { throw Error("texto privado fixture"); } });
  const cookie = cookieOf(await login(send));
  const res = await send("/gestao", { headers: { cookie } });
  assert.equal(res.status, 503);
  assert.match(res.text, /Não foi possível consultar as contribuições/);
  assert.doesNotMatch(res.text, /texto privado fixture/);
});

test("gestão recebe critérios combináveis só após autenticação", async (t) => {
  const calls = [];
  const send = await setup(t, { list: async (filters) => {
    calls.push(filters);
    return { records: [], hasNext: false, total: 0 };
  } });
  const query = "from=2026-11-01&to=2026-11-30&group=1+%E2%80%94+Educa%C3%A7%C3%A3o+Infantil&objective=Objetivo+1&mode=Estrat%C3%A9gia&page=2";
  assert.match((await send(`/gestao?${query}`)).text, /name="password"/);
  assert.deepEqual(calls, []);
  const cookie = cookieOf(await login(send));
  const read = (query) => send(`/gestao?${query}`, { headers: { cookie } });
  const filtered = await read(query);
  assert.equal(filtered.status, 200);
  assert.match(filtered.text, /<option value="1 — Educação Infantil" selected>1 — Educação Infantil<\/option>/);
  assert.deepEqual(calls, [{ page: 2, protocol: null, from: "2026-11-01",
    to: "2026-11-30", group: "1 — Educação Infantil", objective: "Objetivo 1", mode: "Estratégia" }]);
  assert.equal((await read("group=&objective=&from=&to=&mode=")).status, 200);
  assert.deepEqual(calls.at(-1), { page: 1, protocol: null });
  for (const invalid of ["from=2026-02-29", "to=0000-01-01", "to=2026-11-1",
    "from=2026-12-02&to=2026-12-01", "group=A&group=B", "mode=X", "group=%00",
    `group=${"a".repeat(201)}`, `protocol=${fixture.request_id}&group=A`,
    "export=xlsx&group=A"]) {
    assert.equal((await read(invalid)).status, 400, invalid);
  }
  assert.equal(calls.length, 2);
});

test("lista mostra contagem e mantém filtros ao trocar de página", async (t) => {
  const send = await setup(t, { list: async ({ page, group }) => ({
    records: page === 1 && group === "A & B" ? [fixture] : [],
    hasNext: page === 1 && group === "A & B",
    total: group === "A & B" ? 42 : 0,
  }) });
  const cookie = cookieOf(await login(send));
  const read = (query) => send(`/gestao${query}`, { headers: { cookie } });
  const first = await read("?group=A+%26+B&from=2026-11-01");
  assert.match(first.text, /42 contribuições encontradas/);
  assert.match(first.text, /<option value="A &amp; B" selected>Filtro anterior: A &amp; B<\/option>/);
  assert.match(first.text, /href="\/gestao\?from=2026-11-01&amp;group=A\+%26\+B&amp;page=2"/);
  assert.match(first.text, /A exportação inclui todos os envios, mesmo com filtros ativos/);
  assert.match((await read("?group=A+%26+B&page=999")).text, /Página 999[\s\S]*Nenhuma contribuição nesta página/);
  assert.match((await read("?group=Z")).text, /Nenhum resultado para estes filtros/);
  assert.match((await read("")).text, /Ainda não há contribuições recebidas/);
});

test("exportação usa a sessão da gestão e envia anexo privado", async (t) => {
  let now = 1_790_000_000_000;
  let reads = 0;
  const send = await setup(t, { clock: () => now, exportRows: async () => {
    reads++;
    return [fixture];
  } });
  const paths = ["/gestao?export=xlsx", "/api/gestao?export=xlsx"];
  for (const path of paths) {
    const anon = await send(path);
    assert.equal(anon.status, 200);
    assert.match(anon.text, /name="password"/);
    assert.equal(anon.headers["content-disposition"], undefined);
    assert.equal((await send(path, { headers: { host: "preview.example" } })).status, 404);
  }
  assert.equal(reads, 0);
  const cookie = cookieOf(await login(send));
  for (const query of ["export=csv", "export=xlsx&export=xlsx", "export=xlsx&page=2", `export=xlsx&protocol=${fixture.request_id}`]) {
    const invalid = await send(`/gestao?${query}`, { headers: { cookie } });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.headers["content-disposition"], undefined);
  }
  assert.equal(reads, 0);
  for (const path of paths) {
    const file = await send(path, { headers: { cookie } });
    assert.equal(file.status, 200);
    assert.equal(file.headers["cache-control"], "private, no-store, max-age=0");
    assert.equal(file.headers.vary, "Cookie");
    assert.equal(file.headers["x-robots-tag"], "noindex, nofollow");
    assert.equal(file.headers["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.equal(file.headers["content-disposition"], 'attachment; filename="contribuicoes-pme-fraiburgo.xlsx"');
    const parts = unzipSync(file.bytes);
    const sheet = strFromU8(parts["xl/worksheets/sheet1.xml"]);
    assert.match(sheet, /<c r="G2" t="inlineStr"><is><t xml:space="preserve">&lt;script&gt;alert\(1\)&lt;\/script&gt;\nSegunda linha<\/t>/);
    assert.ok(sheet.includes(fixture.request_id));
  }
  now += 1800 * 1000;
  const expired = await send(paths[0], { headers: { cookie } });
  assert.match(expired.text, /name="password"/);
  assert.equal(expired.headers["content-disposition"], undefined);
  assert.equal(reads, 2);
});

test("exportação grande ou indisponível não envia arquivo parcial", async (t) => {
  const overCell = [{ ...fixture, proposal: "x".repeat(32768) }];
  const noisy = randomBytes(4000000).toString("hex");
  const overFile = Array.from({ length: 250 }, (_, i) => ({
    ...fixture, proposal: noisy.slice(i * 32000, (i + 1) * 32000),
  }));
  const signedIn = await setup(t);
  const cookie = cookieOf(await login(signedIn));
  for (const [exportRows, status] of [
    [async () => null, 413], [async () => overCell, 413], [async () => overFile, 413],
    [async () => [{ ...fixture, proposal: "x\n".repeat(254) }], 413],
    [async () => { throw Error("diagnóstico privado fixture"); }, 503],
  ]) {
    const send = await setup(t, { exportRows });
    const res = await send("/gestao?export=xlsx", { headers: { cookie } });
    assert.equal(res.status, status);
    assert.equal(res.headers["content-disposition"], undefined);
    assert.match(res.text, status === 413 ? /excede o limite/ : /Não foi possível exportar/);
    assert.match(res.text, /Voltar para a gestão/);
    assert.doesNotMatch(res.text, /diagnóstico privado fixture/);
  }
});
