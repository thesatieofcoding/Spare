import { Account, Address, Asset, Memo as SdkMemo, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { FetchLike } from "spare-sdk";
import { describe, expect, it } from "vitest";
import { createHorizonAdapter } from "../src/adapters/horizon.js";
import { RpcError, createJsonRpcTransport, createRpcAdapter, type RpcTransport } from "../src/adapters/rpc.js";
import type { RegistryEvent } from "../src/domain/registry.js";
import { ANCHOR_LEDGER, ANCHOR_TX, FOUNDATION_MAINNET, PAYER, rec } from "./fixtures/recorded.js";
import { cursorAt, registryEvent } from "./fixtures/rpc-synthetic.js";

const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const SAC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const sym = (s: string): string => nativeToScVal(s, { type: "symbol" }).toXDR("base64");

interface Call {
  method: string;
  params: any;
}

/** The recorded anchor page, served to a window [startLedger, endLedger) holding its ledger; the cursor is the window's last ledger. */
function anchorPage(p: { startLedger: number; endLedger: number }) {
  const page = rec("rpc-getEvents-usdc-anchor.json") as { events: Array<{ ledger: number }> };
  return { ...page, events: page.events.filter((e) => e.ledger >= p.startLedger && e.ledger < p.endLedger), cursor: cursorAt(p.endLedger - 1) };
}

/** Fake transport serving recorded results; counts calls per method. */
function recorded(over: Partial<Record<string, (p: any) => unknown>> = {}) {
  const calls: Call[] = [];
  const transport: RpcTransport = async (method, params) => {
    calls.push({ method, params });
    if (calls.length > 500) throw new Error("fake transport: too many calls (adapter is looping)");
    const h = over[method];
    if (h) return h(params);
    if (method === "getHealth") return rec("rpc-getHealth.json");
    if (method === "getEvents") return anchorPage(params as { startLedger: number; endLedger: number });
    if (method === "getTransaction") return rec("rpc-getTransaction-anchor.json");
    throw new Error(`unexpected ${method}`);
  };
  return { transport, calls, of: (m: string) => calls.filter((c) => c.method === m) };
}

async function all<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}
const adapter = (t: RpcTransport) => createRpcAdapter({ transport: t, network: "mainnet" });
const tipAt = (latestLedger: number) => ({ status: "healthy", latestLedger, oldestLedger: 1 });
const jsonSafe = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

describe("rpc adapter: health", () => {
  it("maps getHealth to oldest/latest ledger", async () => {
    const { transport } = recorded();
    expect(await adapter(transport).health()).toEqual({ oldestLedger: 65362379, latestLedger: 65483338 });
  });
  it("unhealthy node is an error, not a silent empty window", async () => {
    const { transport } = recorded({ getHealth: () => ({ status: "unhealthy", latestLedger: 1, oldestLedger: 1 }) });
    await expect(adapter(transport).health()).rejects.toThrow(/unhealthy/);
  });
});

describe("rpc adapter: usdcTransfers", () => {
  it("anchor: CAP-67 transfer filter on the USDC SAC, destination topic, opIndex 1, memo from the envelope", async () => {
    const r = recorded();
    const out = await all(adapter(r.transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }));
    const req = r.of("getEvents")[0]!.params;
    expect(req.startLedger).toBe(ANCHOR_LEDGER);
    expect(req.endLedger).toBe(65483339); // node tip (getHealth) + 1: endLedger is exclusive
    expect(req.pagination).toEqual({ limit: 200 });
    expect(req.filters).toHaveLength(1);
    expect(req.filters[0].contractIds).toEqual([SAC]);
    expect(req.filters[0].topics).toEqual([[sym("transfer"), "*", new Address(FOUNDATION_MAINNET).toScVal().toXDR("base64"), "*"]]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      txHash: ANCHOR_TX,
      opIndex: 1,
      ledger: ANCHOR_LEDGER,
      closedAt: "2026-11-14T16:14:07Z",
      opType: "path_payment_strict_receive",
      successful: true,
      to: FOUNDATION_MAINNET,
      asset: { code: "USDC", issuer: USDC_ISSUER },
      amount: 1_000_000n,
    });
    expect(out[0]!.memo).toEqual({ type: "text", bytes: new TextEncoder().encode("spare:spare-demo") });
  });

  it("D6 parity: RPC-derived opIndex/amount/memo equal the Horizon-derived ones for the same payment", async () => {
    const [fromRpc] = await all(adapter(recorded().transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }));
    const pages = [1, 2, 3].map((n) => rec(`horizon-payments-page${n}.json`));
    let i = 0;
    const horizon = createHorizonAdapter({ baseUrl: "https://horizon.stellar.org", fetch: async () => new Response(JSON.stringify(pages[i++])) });
    const fromHorizon = (await all(horizon.payments(FOUNDATION_MAINNET))).find((o) => o.txHash === ANCHOR_TX)!;
    expect(fromRpc).toEqual(fromHorizon);
  });

  it("never propagates the payer (source/from) address", async () => {
    const out = await all(adapter(recorded().transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }));
    expect(jsonSafe(out)).not.toContain(PAYER);
    expect(Object.keys(out[0]!).sort()).toEqual(["amount", "asset", "closedAt", "ledger", "memo", "opIndex", "opType", "successful", "to", "txHash"]);
  });

  it("getTransaction is cached per hash, even when the same page repeats the event", async () => {
    const node = fakeNode({ tip: ANCHOR_LEDGER + 1, events: [anchorEvent(), { ...anchorEvent(), id: "0281223124124344321-0000000009" }] });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }));
    expect(out).toHaveLength(2);
    expect(node.of("getTransaction")).toHaveLength(1);
  });

  it("chunks destinations: 5 topic patterns per filter, 5 filters per request", async () => {
    const accounts = Array.from({ length: 27 }, (_, n) => nth(n));
    const node = fakeNode({ tip: ANCHOR_LEDGER + 1 });
    await all(nodeAdapter(node).usdcTransfers(accounts, { ledger: ANCHOR_LEDGER }));
    const reqs = node.of("getEvents").map((c) => c.params.filters as Array<{ topics: unknown[] }>);
    expect(reqs.map((f) => f.length)).toEqual([5, 1]);
    expect(reqs.flat().map((f) => f.topics.length)).toEqual([5, 5, 5, 5, 5, 2]);
  });

  it("a quiet range is read in contiguous windows of at most 10,000 ledgers up to the node tip", async () => {
    const tip = ANCHOR_LEDGER + 20_000;
    const node = fakeNode({ tip, events: [anchorEvent()] });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }));
    expect(out).toHaveLength(1);
    expect(node.served.map((w) => [w.start, w.end])).toEqual([
      [ANCHOR_LEDGER, ANCHOR_LEDGER + 10_000],
      [ANCHOR_LEDGER + 10_000, ANCHOR_LEDGER + 20_000],
      [ANCHOR_LEDGER + 20_000, tip + 1],
    ]);
    expect(node.of("getEvents").every((c) => c.params.pagination.cursor === undefined)).toBe(true);
  });

  it("a start ledger beyond the node tip yields nothing without querying events", async () => {
    const r = recorded();
    const out = await all(adapter(r.transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: 65483339 }));
    expect(out).toEqual([]);
    expect(r.of("getEvents")).toHaveLength(0);
  });

  it("unknown transaction (outside retention) fails loudly instead of guessing a memo", async () => {
    const r = recorded({ getTransaction: () => ({ status: "NOT_FOUND", latestLedger: 1, oldestLedger: 1 }) });
    await expect(all(adapter(r.transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }))).rejects.toThrow(/NOT_FOUND/);
  });

  it("fee-bump envelopes expose the inner memo and op types", async () => {
    const src = new Account(nth(40), "1");
    const inner = new TransactionBuilder(src, { fee: "100", networkPassphrase: Networks.PUBLIC })
      .addOperation(Operation.payment({ destination: FOUNDATION_MAINNET, asset: new Asset("USDC", USDC_ISSUER), amount: "0.1" }))
      .addMemo(SdkMemo.id("42"))
      .setTimeout(0)
      .build();
    const bumped = TransactionBuilder.buildFeeBumpTransaction(nth(41), "200", inner, Networks.PUBLIC);
    const ev = (rec("rpc-getEvents-usdc-anchor.json") as { events: Array<Record<string, unknown>> }).events[0]!;
    const r = recorded({
      getHealth: () => ({ status: "healthy", latestLedger: ANCHOR_LEDGER + 1, oldestLedger: 1 }),
      getEvents: () => ({ events: [{ ...ev, operationIndex: 0 }], cursor: cursorAt(ANCHOR_LEDGER + 1), latestLedger: ANCHOR_LEDGER, oldestLedger: 1 }),
      getTransaction: () => ({ status: "SUCCESS", ledger: ANCHOR_LEDGER, envelopeXdr: bumped.toEnvelope().toXDR("base64") }),
    });
    const [o] = await all(adapter(r.transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }));
    expect(o).toMatchObject({ opType: "payment", opIndex: 0, memo: { type: "id" } });
  });
});

describe("rpc adapter: registryEvents", () => {
  const A = nth(1);
  it("chunks contract ids 5 per filter, filters on topic0 'spare', and decodes register/update/deactivate", async () => {
    const ids = Array.from({ length: 7 }, (_, n) => nthContract(n));
    const evs = [
      registryEvent({ id: "1-0", ledger: 100, contractId: ids[0]!, kind: "register", account: A, name: "Fund", website: "fund.org" }),
      registryEvent({ id: "2-0", ledger: 120, contractId: ids[0]!, kind: "update", account: A, name: "Fund 2", website: "fund2.org" }),
      registryEvent({ id: "3-0", ledger: 130, contractId: ids[0]!, kind: "deactivate", account: A }),
      registryEvent({ id: "4-0", ledger: 140, contractId: ids[0]!, kind: "mystery", account: A }),
    ];
    const r = recorded({ getHealth: () => tipAt(200), getEvents: () => ({ events: evs, cursor: cursorAt(200), latestLedger: 200, oldestLedger: 1 }) });
    const out: RegistryEvent[] = await all(adapter(r.transport).registryEvents(ids, { ledger: 50 }));
    const filters = r.of("getEvents")[0]!.params.filters as Array<{ contractIds: string[]; topics: string[][] }>;
    expect(filters.map((f) => f.contractIds.length)).toEqual([5, 2]);
    expect(filters[0]!.topics).toEqual([[sym("spare"), "*", "*"]]);
    expect(out.map((e) => [e.kind, e.ledger, e.account, e.name, e.website])).toEqual([
      ["register", 100, A, "Fund", "fund.org"],
      ["update", 120, A, "Fund 2", "fund2.org"],
      ["deactivate", 130, A, undefined, undefined],
    ]);
    expect(out[0]!.contractId).toBe(ids[0]);
  });
});

describe("rpc adapter: registryEvents contract accounts", () => {
  it("ignores events whose account is a contract (C...) address", async () => {
    const cid = nthContract(0);
    const evs = [
      registryEvent({ id: "1-0", ledger: 100, contractId: cid, kind: "register", account: nthContract(9) }),
      registryEvent({ id: "2-0", ledger: 101, contractId: cid, kind: "register", account: nth(1) }),
    ];
    const r = recorded({ getHealth: () => tipAt(200), getEvents: () => ({ events: evs, cursor: cursorAt(200), latestLedger: 200, oldestLedger: 1 }) });
    const out: RegistryEvent[] = await all(adapter(r.transport).registryEvents([cid], { ledger: 50 }));
    expect(out.map((e) => e.account)).toEqual([nth(1)]);
  });
});

describe("rpc adapter: liveUntil", () => {
  const CID = nthContract(3);
  const ACCOUNT = nth(5);

  it("asks getLedgerEntries for persistent contract data Vec[Symbol(Foundation), Address] (DataKey::Foundation)", async () => {
    const r = recorded({ getLedgerEntries: () => rec("rpc-getLedgerEntries-missing.json") });
    await adapter(r.transport).liveUntil(CID, ACCOUNT);
    const keys = r.of("getLedgerEntries")[0]!.params.keys as string[];
    expect(keys).toHaveLength(1);
    const k = xdr.LedgerKey.fromXDR(keys[0]!, "base64");
    if (k.type !== "contractData") throw new Error("expected contractData key");
    expect(Address.fromScAddress(k.contractData.contract).toString()).toBe(CID);
    expect(k.contractData.durability).toBe(xdr.ContractDataDurability.persistent);
    expect(k.contractData.key.toXDR("base64")).toBe(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Foundation"), new Address(ACCOUNT).toScVal()]).toXDR("base64"));
  });

  it("returns liveUntilLedgerSeq for a live entry and null when the entry is missing or archived", async () => {
    const live = recorded({ getLedgerEntries: () => ({ entries: [{ key: "k", xdr: "x", lastModifiedLedgerSeq: 10, liveUntilLedgerSeq: 5_123_456 }], latestLedger: 11 }) });
    expect(await adapter(live.transport).liveUntil(CID, ACCOUNT)).toBe(5_123_456);
    const missing = recorded({ getLedgerEntries: () => rec("rpc-getLedgerEntries-missing.json") });
    expect(await adapter(missing.transport).liveUntil(CID, ACCOUNT)).toBeNull();
    const none = recorded({ getLedgerEntries: () => ({ latestLedger: 11 }) });
    expect(await adapter(none.transport).liveUntil(CID, ACCOUNT)).toBeNull();
  });
});

const nth = (n: number): string => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const nthContract = (n: number): string => StrKey.encodeContract(Buffer.alloc(32, n));

// ---------------------------------------------------------------------------------------------
// getEvents ledger windows. Since 2026-12-09 mainnet RPC refuses wide scans of the busy USDC SAC:
// `-32001 request exceeded processing limit threshold` (stellar-rpc's getEvents execution limit).

type NodeEvent = { id: string; ledger: number } & Record<string, unknown>;

/**
 * HTTP-level model of a stellar-rpc node for getEvents: `endLedger` is exclusive, one scan covers at most
 * `scanCap` ledgers (10,000 on mainnet), a scan wider than `maxSpan` ledgers is refused with -32001, and a
 * cursor cannot be combined with a range. A full page's cursor is its last event id, otherwise it is the
 * last ledger scanned. `served` records the ledger ranges actually scanned, `refused` the -32001 answers.
 */
function fakeNode(o: { tip: number; events?: NodeEvent[]; maxSpan?: number; scanCap?: number; maxLimit?: number }) {
  const calls: Call[] = [];
  const served: Array<{ start: number; end: number; limit: number }> = [];
  let refused = 0;
  const events = [...(o.events ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  const fetch: FetchLike = async (_url, init) => {
    const { id, method, params } = JSON.parse(String(init!.body)) as { id: number; method: string; params: any };
    calls.push({ method, params });
    if (calls.length > 500) throw new Error("fake node: too many calls (adapter is looping)");
    const reply = (body: object) => new Response(JSON.stringify({ jsonrpc: "2.0", id, ...body }));
    const fail = (code: number, message: string) => reply({ error: { code, message } });
    if (method === "getHealth") return reply({ result: { status: "healthy", latestLedger: o.tip, oldestLedger: 1 } });
    if (method === "getTransaction") return reply({ result: rec("rpc-getTransaction-anchor.json") });
    if (method !== "getEvents") return fail(-32601, "method not found");
    const cursor: string | undefined = params.pagination?.cursor;
    if (cursor !== undefined && (params.startLedger !== undefined || params.endLedger !== undefined)) return fail(-32602, "ledger ranges and cursor cannot both be set");
    const start: number = cursor === undefined ? params.startLedger : Number(BigInt(cursor.split("-")[0]!) >> 32n);
    if (start > o.tip) return fail(-32600, `startLedger must be within the ledger range: 1 - ${o.tip}`);
    const limit: number = params.pagination?.limit ?? 100;
    if (limit > (o.maxLimit ?? 10_000)) return fail(-32602, "limit must not exceed the node maximum");
    const end = Math.min(params.endLedger ?? Infinity, start + (o.scanCap ?? 10_000), o.tip + 1);
    if (end - start > (o.maxSpan ?? Infinity)) {
      refused += 1;
      return fail(-32001, "[-32001] request exceeded processing limit threshold");
    }
    served.push({ start, end, limit });
    const page = events.filter((e) => e.ledger >= start && e.ledger < end && (cursor === undefined || e.id > cursor)).slice(0, limit);
    return reply({ result: { events: page, cursor: page.length === limit ? page.at(-1)!.id : cursorAt(end - 1), latestLedger: o.tip, oldestLedger: 1 } });
  };
  return { fetch, calls, served, refused: () => refused, of: (m: string) => calls.filter((c) => c.method === m) };
}

const nodeAdapter = (node: { fetch: FetchLike }) => adapter(createJsonRpcTransport({ url: "https://rpc.example", fetch: node.fetch }));
const anchorEvent = (): NodeEvent => (rec("rpc-getEvents-usdc-anchor.json") as { events: NodeEvent[] }).events[0]!;
/** The anchor USDC transfer moved to `ledger` (event id = TOID of ledger/tx 1/op 1, then event index `n`). */
const usdcAt = (ledger: number, n = 0): NodeEvent => ({
  ...anchorEvent(),
  ledger,
  id: `${((BigInt(ledger) << 32n) | (1n << 12n) | 1n).toString().padStart(19, "0")}-${String(n).padStart(10, "0")}`,
});
/** Served ranges are contiguous: each starts where the previous one ended, so no ledger is skipped. */
const contiguous = (served: Array<{ start: number; end: number }>): boolean => served.every((w, i) => i === 0 || w.start === served[i - 1]!.end);

describe("rpc adapter: getEvents ledger windows", () => {
  const FROM = 65_892_524; // the stuck mainnet start ledger (cursor 65892523 + 1)

  it("mainnet -32001: a refused scan is retried on half the window, and every ledger up to the tip is still read", async () => {
    const tip = FROM + 25_000;
    const node = fakeNode({ tip, maxSpan: 3_000, events: [usdcAt(FROM), usdcAt(FROM + 7_777), usdcAt(tip)] });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM }));
    expect(out.map((t) => t.ledger)).toEqual([FROM, FROM + 7_777, tip]);
    expect(node.refused()).toBeGreaterThan(0);
    expect(node.served[0]!.start).toBe(FROM);
    expect(node.served.at(-1)!.end).toBe(tip + 1);
    expect(contiguous(node.served)).toBe(true);
  });

  it("retries are bounded: -32001 even on a one-ledger window fails loudly with the node's error", async () => {
    const node = fakeNode({ tip: FROM + 50_000, maxSpan: 0 });
    await expect(all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM }))).rejects.toThrow(
      "RPC getEvents: -32001 [-32001] request exceeded processing limit threshold",
    );
    // 10000, 5000, 2500, 1250, 625, 312, 156, 78, 39, 19, 9, 4, 2, 1
    expect(node.of("getEvents").map((c) => c.params.endLedger - c.params.startLedger)).toEqual([10_000, 5_000, 2_500, 1_250, 625, 312, 156, 78, 39, 19, 9, 4, 2, 1]);
    expect(node.served).toEqual([]);
  });

  it("other RPC errors are not retried", async () => {
    const r = recorded({ getEvents: () => Promise.reject(new RpcError("getEvents", -32602, "invalid parameters")) });
    await expect(all(adapter(r.transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: ANCHOR_LEDGER }))).rejects.toThrow("RPC getEvents: -32602 invalid parameters");
    expect(r.of("getEvents")).toHaveLength(1);
  });

  it("a node that scans less than asked (scan cap, lagging node): the next window starts after the last ledger it scanned", async () => {
    const tip = FROM + 25_000;
    const node = fakeNode({ tip, scanCap: 3_000, events: [usdcAt(FROM + 5_000), usdcAt(FROM + 24_000)] });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM }));
    expect(out.map((t) => t.ledger)).toEqual([FROM + 5_000, FROM + 24_000]);
    expect(node.served[0]).toMatchObject({ start: FROM, end: FROM + 3_000 });
    expect(node.served.at(-1)!.end).toBe(tip + 1);
    expect(contiguous(node.served)).toBe(true);
  });

  it("a full page that ends inside a ledger: the window restarts at that ledger and the rest of it is read once", async () => {
    const events = [
      ...Array.from({ length: 150 }, (_, n) => usdcAt(FROM, n)),
      ...Array.from({ length: 100 }, (_, n) => usdcAt(FROM + 1, n)),
      usdcAt(FROM + 50),
    ];
    const node = fakeNode({ tip: FROM + 60, events });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM }));
    expect(out).toHaveLength(251);
    expect(out.filter((t) => t.ledger === FROM + 1)).toHaveLength(100);
  });

  it("more than a page of events in one ledger: that ledger is read alone with the node's maximum page", async () => {
    const node = fakeNode({ tip: FROM + 60, events: [...Array.from({ length: 250 }, (_, n) => usdcAt(FROM, n)), usdcAt(FROM + 9)] });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM }));
    expect(out).toHaveLength(251);
    expect(node.served).toContainEqual({ start: FROM, end: FROM + 1, limit: 10_000 });
  });

  it("a ledger with more matching events than the node's maximum page fails loudly instead of skipping some", async () => {
    const node = fakeNode({ tip: FROM + 60, maxLimit: 10_000, events: Array.from({ length: 10_001 }, (_, n) => usdcAt(FROM, n)) });
    await expect(all(nodeAdapter(node).registryEvents([SAC], { ledger: FROM }))).rejects.toThrow(/ledger 65892524/);
  });

  it("with `until`, reads exactly through that ledger without asking the node for its tip", async () => {
    const node = fakeNode({ tip: FROM + 30_000, events: [usdcAt(FROM + 12_345), usdcAt(FROM + 12_346)] });
    const out = await all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM, until: FROM + 12_345 }));
    expect(out.map((t) => t.ledger)).toEqual([FROM + 12_345]);
    expect(node.served.at(-1)!.end).toBe(FROM + 12_346);
    expect(node.of("getHealth")).toHaveLength(0);
  });

  it("a node behind `until` fails loudly instead of letting the cursor pass ledgers it has not served", async () => {
    const node = fakeNode({ tip: FROM + 100 });
    await expect(all(nodeAdapter(node).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM, until: FROM + 200 }))).rejects.toThrow(/startLedger must be within the ledger range/);
  });

  it("a node whose cursor does not advance fails loudly instead of looping", async () => {
    const r = recorded({ getHealth: () => tipAt(FROM + 100), getEvents: (p) => ({ events: [], cursor: cursorAt(p.startLedger - 1), latestLedger: FROM + 100, oldestLedger: 1 }) });
    await expect(all(adapter(r.transport).usdcTransfers([FOUNDATION_MAINNET], { ledger: FROM }))).rejects.toThrow(/no progress at ledger 65892524/);
  });
});
