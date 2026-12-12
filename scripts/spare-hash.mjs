#!/usr/bin/env node
// SHA-256 of the exact bytes of a decision note or an evidence file
// (docs/approval-policy.md). The hex output is what `apply --evidence_hash`
// and the decisions' `--note_hash` take.
//
// Usage:
//   node scripts/spare-hash.mjs <file>...          hash local files (decision notes)
//   node scripts/spare-hash.mjs --evidence <host>  fetch https://<host>/.well-known/spare-evidence.json,
//                                                  print its hash and whether CORS allows any origin
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Evidence files are small JSON documents; anything larger is refused. */
export const MAX_EVIDENCE_BYTES = 4096;

const HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Lowercase hex SHA-256 of the exact bytes (no normalization of any kind). */
export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** `https://<website>/.well-known/spare-evidence.json`; `website` is a bare lowercase hostname. */
export function evidenceUrl(website) {
  if (!HOSTNAME.test(website)) throw new Error(`not a bare lowercase hostname: ${JSON.stringify(website)}`);
  return `https://${website}/.well-known/spare-evidence.json`;
}

/**
 * Fetch the evidence file of `website` without following redirects.
 * Returns `{ url, bytes, hash, cors }`; `cors` is true only for `Access-Control-Allow-Origin: *`.
 */
export async function fetchEvidence(website, fetchImpl = fetch) {
  const url = evidenceUrl(website);
  const res = await fetchImpl(url, { redirect: "error" });
  if (res.status !== 200) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_EVIDENCE_BYTES) {
    throw new Error(`${url}: too large (${bytes.length} bytes, max ${MAX_EVIDENCE_BYTES})`);
  }
  const cors = res.headers.get("access-control-allow-origin")?.trim() === "*";
  return { url, bytes, hash: sha256Hex(bytes), cors };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--evidence" && args[1]) {
    const r = await fetchEvidence(args[1]);
    console.log(`${r.hash}  ${r.url}`);
    console.log(`CORS Access-Control-Allow-Origin: * ${r.cors ? "yes" : "NO"}`);
    process.exit(r.cors ? 0 : 1);
  } else if (args.length > 0 && !args[0].startsWith("--")) {
    for (const file of args) console.log(`${sha256Hex(readFileSync(file))}  ${file}`);
  } else {
    console.error("usage: node scripts/spare-hash.mjs <file>... | --evidence <hostname>");
    process.exit(2);
  }
}
