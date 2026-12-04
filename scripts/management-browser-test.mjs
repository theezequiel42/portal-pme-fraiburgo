import assert from "node:assert/strict";
import { chromium } from "playwright";
import { loginPage, listPage } from "../server/management-view.mjs";
import { contributionsWorkbook, xlsxContentType } from "../server/management-xlsx.mjs";

const origin = "https://portal-pme.vercel.app";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  let html = loginPage();
  let exportRequest;
  const workbook = contributionsWorkbook([{ proposal: "Ação\nSegunda linha" }]);
  await page.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== "/gestao") return route.fulfill({ status: 404 });
    if (url.search === "?export=xlsx") {
      exportRequest = { method: request.method(), path: url.pathname };
      return route.fulfill({
        status: 200, contentType: xlsxContentType,
        headers: { "content-disposition": 'attachment; filename="contribuicoes-pme-fraiburgo.xlsx"' },
        body: workbook,
      });
    }
    if (request.method() === "POST") return route.fulfill({ status: 200, body: "fixture" });
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer" },
      body: html,
    });
  });
  await page.goto(`${origin}/gestao`);
  const exportButton = page.getByRole("button", { name: "Exportar todas as contribuições (.xlsx)", exact: true });
  assert.equal(await exportButton.count(), 0);
  await page.getByLabel("Usuário").fill("admin");
  await page.getByLabel("Senha").fill("somente fixture de teste");
  const login = page.waitForRequest((req) => req.method() === "POST");
  await page.getByRole("button", { name: "Entrar" }).click();
  assert.equal(await (await login).headerValue("origin"), origin, "origem do login no navegador");
  html = listPage({ records: [], page: 1, protocol: null, hasNext: false });
  await page.goto(`${origin}/gestao`);
  const logout = page.waitForRequest((req) => req.method() === "POST");
  await page.getByRole("button", { name: "Sair" }).click();
  assert.equal(await (await logout).headerValue("origin"), origin, "origem do logout no navegador");
  const protocol = "12345678-abcd-4321-9876-123456789abc";
  html = listPage({ records: [], page: 1, protocol, hasNext: false });
  await page.goto(`${origin}/gestao?protocol=${protocol}`);
  await exportButton.waitFor({ state: "visible", timeout: 5000 });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 5000 }),
    exportButton.press("Enter", { timeout: 5000 }),
  ]);
  assert.equal(download.suggestedFilename(), "contribuicoes-pme-fraiburgo.xlsx");
  assert.equal(await download.failure(), null);
  assert.deepEqual(exportRequest, { method: "GET", path: "/gestao" });
  console.log("Exportação acionável pelo teclado, sem carregar o filtro de protocolo.");
  console.log("Formulários de login e logout enviam a origem oficial.");

  const full = `${"😀".repeat(181)}\nTexto integral & <literal>`;
  html = listPage({ records: [{ request_id: protocol, received_at: null, group_label: "Educação",
    objective: "Objetivo 1", mode: "Estratégia", strategy: "1.1", proposal: full,
    problem: "Problema integral", justification: "" }], page: 1, protocol: null, hasNext: false });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route(`${origin}/style.css`, (route) => route.fulfill({ path: "dist/style.css" }));
  await page.goto(`${origin}/gestao`);
  const card = page.getByRole("article");
  assert.equal(await card.getByRole("heading", { name: "Objetivo 1", exact: true }).count(), 1);
  assert.equal(await card.locator(".management-preview").textContent(), `${"😀".repeat(180)}…`);
  await card.locator("summary").press("Enter");
  assert.equal(await card.locator(".management-text").nth(1).textContent(), full);
  assert.equal(await card.locator("details").evaluate((details) => details.open), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByLabel("De (Brasília)", { exact: true }).fill("2026-11-01");
  const group = page.getByRole("combobox", { name: "Grupo de trabalho", exact: true });
  assert.equal(await group.count(), 1);
  assert.equal(await group.inputValue(), "");
  assert.equal(await group.getByRole("option", { name: "Todos os grupos", exact: true }).count(), 1);
  assert.equal(await group.getByRole("option", { name: "3 A — Fundamental — Anos Iniciais", exact: true }).count(), 1);
  await group.selectOption({ label: "3 B — Fundamental — Anos Finais" });
  await page.getByLabel("Modalidade").selectOption("Estratégia");
  const [filterRequest] = await Promise.all([
    page.waitForRequest((req) => new URL(req.url()).searchParams.has("group")),
    page.getByRole("button", { name: "Aplicar filtros" }).press("Enter"),
  ]);
  assert.equal(filterRequest.method(), "GET");
  const params = new URL(filterRequest.url()).searchParams;
  assert.deepEqual(Object.fromEntries(params), {
    from: "2026-11-01", to: "", group: "3 B — Fundamental — Anos Finais", objective: "", mode: "Estratégia",
  });
  console.log("Gestão a 320 px: filtros sem rolagem horizontal e contribuição integral acessível por teclado.");
} finally {
  await browser.close();
}
