import { createHmac } from "node:crypto";
import { isIP } from "node:net";

export function loginKey(req, key) {
  // The production Vercel edge supplies this header; never fall back to a
  // caller-selected forwarding header or a shared proxy socket address.
  const address = req.headers["x-vercel-forwarded-for"];
  if (typeof address !== "string" || address.includes("%")) return null;
  const version = isIP(address);
  if (!version) return null;
  let canonical = address;
  if (version === 6) {
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
    if (mapped) {
      const hi = Number.parseInt(mapped[1], 16);
      const lo = Number.parseInt(mapped[2], 16);
      canonical = [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
    }
  }
  return createHmac("sha256", key).update("pme-management-ip-v1\0").update(canonical).digest("hex");
}

export function createLoginLimiter(query) {
  return async (ipKey) => {
    const { rows: [row] } = await query("SELECT pme_auth.consume_login_attempt($1) AS retry_after", [ipKey]);
    return row?.retry_after;
  };
}