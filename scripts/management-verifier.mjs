import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { deriveKey, MAX_PASSWORD_BYTES } from "../server/management-auth.mjs";

export async function makeVerifier(password) {
  if (
    typeof password !== "string" ||
    Buffer.byteLength(password) > MAX_PASSWORD_BYTES ||
    [...password].length < 16
  ) {
    throw new Error(
      "A frase-senha deve ter pelo menos 16 caracteres e no máximo 256 bytes.",
    );
  }
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return `scrypt-v1:${salt.toString("hex")}:${key.toString("hex")}`;
}

async function readPassword() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX_PASSWORD_BYTES) throw new Error("Entrada acima do limite.");
    chunks.push(chunk);
  }
  // Keep an initial BOM and all whitespace as part of the passphrase.
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    Buffer.concat(chunks, bytes),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length !== 2)
      throw new Error("Argumentos não são aceitos.");
    process.stdout.write(`${await makeVerifier(await readPassword())}\n`);
  } catch {
    process.stderr.write(
      "Não foi possível gerar o verificador. Informe a frase-senha via stdin (UTF-8, mínimo de 16 caracteres, máximo de 256 bytes).\n",
    );
    process.exitCode = 1;
  }
}
