import assert from "node:assert/strict";
import { chromium } from "playwright";
import { loginPage, listPage } from "../server/management-view.mjs";

const origin = "https://portal-pme.vercel.app";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  let html = loginPage();
  await page.route(`${origin}/**`, async (route) => {
    const request = route.request();
    if (new URL(request.url()).pathname !== "/gestao") return route.fulfill({ status: 404 });
    if (request.method() === "POST") return route.fulfill({ status: 200, body: "fixture" });
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer" },
      body: html,
    });
  });
  await page.goto(`${origin}/gestao`);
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
  console.log("Formulários de login e logout enviam a origem oficial.");
} finally {
  await browser.close();
}
