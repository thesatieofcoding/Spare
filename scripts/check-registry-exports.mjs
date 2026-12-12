#!/usr/bin/env node
// Asserts a built contract WASM exports exactly the allowed contract functions
// (no upgrade entry point; the registry has no admin either).
// Usage: node scripts/check-registry-exports.mjs [--contract registry|foundations] [path.wasm]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ALLOWLIST = ["register", "update", "deactivate", "get", "is_active"];
export const CONTRACTS = {
  registry: { allowlist: ALLOWLIST, wasm: "target/wasm32v1-none/release/spare_registry.wasm" },
  foundations: {
    allowlist: [
      "__constructor", "apply", "approve", "reject", "suspend", "withdraw",
      "propose_admin", "accept_admin", "get", "admin", "pending_admin",
    ],
    wasm: "target/wasm32v1-none/release/spare_foundations.wasm",
  },
};
const FUNC_KIND = 0;

function readLeb(buf, pos) {
  let result = 0;
  let shift = 0;
  for (;;) {
    if (pos >= buf.length) throw new Error("invalid wasm: truncated LEB128");
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return [result >>> 0, pos];
    shift += 7;
  }
}

/** Returns [{name, kind}] from the export section (kind 0 = function). */
export function parseWasmExports(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x0061736d || buf.readUInt32LE(4) !== 1) {
    throw new Error("not a wasm module (bad magic/version)");
  }
  let pos = 8;
  while (pos < buf.length) {
    const id = buf[pos++];
    let size;
    [size, pos] = readLeb(buf, pos);
    const end = pos + size;
    if (end > buf.length) throw new Error("invalid wasm: section overruns file");
    if (id === 7) {
      let count;
      let p;
      [count, p] = readLeb(buf, pos);
      const out = [];
      for (let i = 0; i < count; i++) {
        let len;
        [len, p] = readLeb(buf, p);
        const name = buf.toString("utf8", p, p + len);
        p += len;
        const kind = buf[p++];
        [, p] = readLeb(buf, p); // index
        out.push({ name, kind });
      }
      return out;
    }
    pos = end;
  }
  return [];
}

export function checkExports(buf, allowlist = ALLOWLIST) {
  const fns = parseWasmExports(buf).filter((e) => e.kind === FUNC_KIND).map((e) => e.name);
  const extra = fns.filter((n) => !allowlist.includes(n)).sort();
  const missing = allowlist.filter((n) => !fns.includes(n)).sort();
  return { ok: extra.length === 0 && missing.length === 0, extra, missing };
}

/** `[--contract <name>] [path.wasm]`; defaults to the registry and its release WASM. */
export function parseArgs(argv) {
  let contract = "registry";
  let file;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--contract") contract = argv[++i];
    else file = argv[i];
  }
  if (!Object.hasOwn(CONTRACTS, contract)) throw new Error(`unknown contract: ${contract}`);
  return { contract, file: file ?? CONTRACTS[contract].wasm };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { contract, file } = parseArgs(process.argv.slice(2));
  const { allowlist } = CONTRACTS[contract];
  const r = checkExports(readFileSync(file), allowlist);
  if (!r.ok) {
    console.error(`${contract} exports mismatch in ${file}: extra=[${r.extra}] missing=[${r.missing}]`);
    process.exit(1);
  }
  console.log(`${contract} exports OK: ${[...allowlist].sort().join(",")}`);
}
