import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, randomBytes, scrypt } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { makeVerifier } from "../scripts/management-verifier.mjs";
import {
  issueSession,
  parseVerifier,
  readSessionCookie,
  verifyPassword,
  verifySession,
} from "../server/management-auth.mjs";

test("verifica senha scrypt", async () => {
  const salt = randomBytes(16);
  const password = "árvore âmbar relógio verde 🔑";
  const key = await promisify(scrypt)(Buffer.from(password, "utf8"), salt, 32, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 192 * 1024 * 1024,
  });
  const value = `scrypt-v1:${salt.toString("hex")}:${key.toString("hex")}`;
  const verifier = parseVerifier(value);
  assert.deepEqual(verifier, { salt, key });
  assert.equal(await verifyPassword(password, verifier), true);
  assert.equal(await verifyPassword("senha errada", verifier), false);
  assert.equal(
    await verifyPassword(password.normalize("NFD"), verifier),
    false,
  );
  assert.equal(await verifyPassword(`${password} `, verifier), false);
  assert.equal(await verifyPassword("é".repeat(129), verifier), false);
  assert.equal(await verifyPassword("", verifier), false);
  assert.equal(await verifyPassword(null, verifier), false);
  assert.equal(
    await verifyPassword(password, { salt, key: key.subarray(1) }),
    false,
  );
  for (const malformed of [
    null,
    "",
    `${value}\n`,
    `${value}:extra`,
    value.slice(0, -1),
    value.replace(/^scrypt-v1:./, "scrypt-v1:F"),
  ]) {
    assert.equal(parseVerifier(malformed), null);
    assert.equal(
      await verifyPassword(password, parseVerifier(malformed)),
      false,
    );
  }
});

test("gera verificador com sal novo e valida a frase-senha", async () => {
  const password = "  âmbar relógio bosque vento 🔑  ";
  const first = parseVerifier(await makeVerifier(password));
  const second = parseVerifier(await makeVerifier(password));
  assert.ok(first && second);
  assert.notDeepEqual(first.salt, second.salt);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password, second), true);
  await assert.rejects(makeVerifier("curta"));
  await assert.rejects(makeVerifier("🔑".repeat(15)));
  await assert.rejects(makeVerifier("é".repeat(129)));
});

test("gera verificador pela CLI apenas a partir do stdin, sem alterar a entrada", async () => {
  const script = fileURLToPath(
    new URL("../scripts/management-verifier.mjs", import.meta.url),
  );
  const run = (input, ...args) =>
    spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8" });
  const password = "\uFEFFá".repeat(50) + "abcd\n\n"; // 256 bytes, including BOM and line breaks.
  const success = run(password);
  assert.equal(success.status, 0);
  assert.equal(success.stderr, "");
  assert.match(success.stdout, /^scrypt-v1:[0-9a-f]{32}:[0-9a-f]{64}\n$/);
  assert.equal(
    await verifyPassword(password, parseVerifier(success.stdout.slice(0, -1))),
    true,
  );
  for (const failure of [
    run("curta"),
    run(password + "!"),
    run(password, password),
    run(
      Buffer.concat([
        Buffer.from("entrada sintética longa"),
        Buffer.from([0xff]),
      ]),
    ),
  ]) {
    assert.equal(failure.status, 1);
    assert.equal(failure.stdout, "");
    assert.ok(!failure.stderr.includes(password));
    assert.ok(!failure.stderr.includes("curta"));
  }
});

test("sessão expira e rejeita adulteração", () => {
  const now = 1796382000;
  const key = randomBytes(32);
  const verifier = `scrypt-v1:${randomBytes(16).toString("hex")}:${randomBytes(32).toString("hex")}`;
  const rotated = `scrypt-v1:${randomBytes(16).toString("hex")}:${randomBytes(32).toString("hex")}`;
  const token = issueSession(key, verifier, now);
  assert.match(token, /^v1\.1796382000\.[0-9a-f]{32}\.[0-9a-f]{64}$/);
  assert.notEqual(token, issueSession(key, verifier, now));
  const [version, iat, nonce, mac] = token.split(".");
  assert.equal(
    mac,
    createHmac("sha256", key)
      .update(`${version}.${iat}.${nonce}\0${verifier}`)
      .digest("hex"),
  );
  assert.equal(verifySession(token, key, verifier, now), true);
  assert.equal(verifySession(token, key, verifier, now + 1799), true);
  assert.equal(verifySession(token, key, verifier, now + 1800), false);
  assert.equal(verifySession(token, key, verifier, now - 1), false);
  assert.equal(verifySession(token, key, verifier, NaN), false);
  assert.equal(verifySession(token, randomBytes(32), verifier, now), false);
  assert.equal(verifySession(token, Buffer.alloc(31), verifier, now), false);
  assert.equal(verifySession(token, key, rotated, now), false);
  const changed = `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`;
  for (const malformed of [
    changed,
    `${token}.`,
    `${token}\n`,
    `${token}extra`,
    token.slice(0, -1),
    null,
  ]) {
    assert.equal(verifySession(malformed, key, verifier, now), false);
  }
});

test("sessão expira e rejeita adulteração: lê apenas um cookie com o nome exato", () => {
  const name = "__Host-pme_admin";
  assert.equal(
    readSessionCookie(`other=foo;\t${name}=v1.%2E; end=bar`),
    "v1.%2E",
  );
  assert.equal(readSessionCookie(`${name}=raw=tail`), "raw=tail");
  for (const invalid of [
    undefined,
    [`${name}=token`],
    `${name}_other=token`,
    `${name}=`,
    `${name}=token; ${name}=token`,
    `${name}=; ${name}=token`,
    `${name}=token;${name}=`,
  ]) {
    assert.equal(readSessionCookie(invalid), null);
  }
});
