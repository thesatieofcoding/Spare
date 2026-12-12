import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_EVIDENCE_BYTES, evidenceUrl, fetchEvidence, sha256Hex } from "./spare-hash.mjs";

const enc = (s) => new TextEncoder().encode(s);

test("sha256Hex matches the standard vectors", () => {
  assert.equal(sha256Hex(enc("")), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex(enc("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("sha256Hex hashes the exact bytes: line endings and BOM change the hash", () => {
  const base = sha256Hex(enc('{"a":1}\n'));
  assert.notEqual(sha256Hex(enc('{"a":1}\r\n')), base);
  assert.notEqual(sha256Hex(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('{"a":1}\n')])), base);
  assert.notEqual(sha256Hex(enc('{"a": 1}\n')), base);
});

test("evidenceUrl builds the well-known URL from a bare hostname", () => {
  assert.equal(evidenceUrl("uno.org"), "https://uno.org/.well-known/spare-evidence.json");
  for (const bad of ["https://uno.org", "uno.org/", "Uno.org", "uno.org:443", "", "uno"]) {
    assert.throws(() => evidenceUrl(bad), /hostname/, bad);
  }
});

function fakeFetch({ status = 200, body = '{"spare_evidence":1}\n', headers = { "access-control-allow-origin": "*" } } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return new Response(body, { status, headers });
  };
  return { fn, calls };
}

test("fetchEvidence returns the hash of the served bytes and the CORS result", async () => {
  const body = '{"spare_evidence":1,"name":"Uno"}\n';
  const f = fakeFetch({ body });
  const r = await fetchEvidence("uno.org", f.fn);
  assert.equal(r.url, "https://uno.org/.well-known/spare-evidence.json");
  assert.equal(r.hash, sha256Hex(enc(body)));
  assert.equal(r.cors, true);
  assert.equal(f.calls[0].url, r.url);
  assert.equal(f.calls[0].init.redirect, "error");
});

test("fetchEvidence reports missing or narrow CORS as not allowed", async () => {
  assert.equal((await fetchEvidence("uno.org", fakeFetch({ headers: {} }).fn)).cors, false);
  const narrow = fakeFetch({ headers: { "access-control-allow-origin": "https://uno.org" } });
  assert.equal((await fetchEvidence("uno.org", narrow.fn)).cors, false);
});

test("fetchEvidence fails on a non-200 response or an oversized file", async () => {
  await assert.rejects(fetchEvidence("uno.org", fakeFetch({ status: 404 }).fn), /404/);
  const big = fakeFetch({ body: "x".repeat(MAX_EVIDENCE_BYTES + 1) });
  await assert.rejects(fetchEvidence("uno.org", big.fn), /too large/);
  const max = fakeFetch({ body: "x".repeat(MAX_EVIDENCE_BYTES) });
  assert.equal((await fetchEvidence("uno.org", max.fn)).bytes.length, MAX_EVIDENCE_BYTES);
});
