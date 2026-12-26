// Spare testnet seed for `spare-foundations` (docs/approval-policy.md, contracts/foundations).
//
//   site  Writes each demo foundation's stellar.toml, spare-evidence.json and index.html into
//         apps/demo-foundations/public/f/<slug>/ (no network). Deploy that site afterwards.
//   run   On TESTNET: recreates the 2-of-3 admin account, deploys a new contract, funds the demo
//         foundations, applies, and replays the demo decisions signed by two admin signers.
//
//   decisions <CONTRACT_ID>  On TESTNET: shows every other call on the seeded contract (suspend,
//         reject, withdraw, admin rotation). Ends as it started: Uno approved, same admin.
//
// Secrets are read at runtime with `stellar keys secret <name>` and never written anywhere.
// See README.md in this folder.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import {
  Address, Asset, BASE_FEE, Contract, Horizon, Keypair, Networks, Operation, SorobanDataBuilder, StrKey, Transaction,
  TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { parse } from "smol-toml";
import { fetchEvidence, sha256Hex } from "../spare-hash.mjs";

const PASSPHRASE = "Test SDF Network ; September 2015";
const HORIZON = "https://horizon-testnet.stellar.org";
const RPC = "https://soroban-testnet.stellar.org";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const WASM = "target/wasm32v1-none/release/spare_foundations.wasm";
const SITE_DIR = "apps/demo-foundations/public/f";
const POLICY_DEMO = "https://github.com/thesatieofcoding/Spare/blob/main/docs/approval-policy.md#demo-foundations-testnet-only";
/** Added to the simulated resource fee: the envelope grows with each admin signature. */
const RESOURCE_FEE_MARGIN = 100_000n;
/** ~60 days: covers the sprint and its review. The contract never extends its own code. */
const CODE_TTL_LEDGERS = 1_036_800;

/** Keystore names. Create each once with `stellar keys generate <name>` and back up its secret. */
const ADMIN_KEY = "spare-fdn-admin";
const SIGNER_KEYS = ["spare-fdn-signer-1", "spare-fdn-signer-2"] as const;
/** The third admin signer is a wallet account: only its public key is needed (env SPARE_WALLET_SIGNER). */
const ADMIN_THRESHOLD = 2;

type Decision = { kind: "approve" } | { kind: "reject" | "suspend"; reason: string; notes: string };
interface DemoFoundation {
  slug: string;
  key: string;
  name: string;
  website: string;
  decisions: Decision[];
}

/**
 * Demo foundations (testnet only, operated by the Spare builder, labelled Demo). Week 1 seeds one
 * approved foundation; week 3 adds one per status (Pending, Rejected, Suspended).
 */
const DEMO: DemoFoundation[] = [
  {
    slug: "uno",
    key: "spare-fdn-demo-uno",
    name: "Fundación Demo Uno",
    website: "uno.demo.donatespare.xyz",
    decisions: [{ kind: "approve" }],
  },
];

const horizon = new Horizon.Server(HORIZON);
const soroban = new rpc.Server(RPC);
const link = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function stellarKeys(cmd: "address" | "secret", name: string): string {
  try {
    return execFileSync("stellar", ["keys", cmd, name], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    throw new Error(
      `Missing key "${name}". Create it with: stellar keys generate ${name}\n` +
        `Then back it up (stellar keys secret ${name}) in your password manager before using it.`,
    );
  }
}
const publicKey = (name: string) => stellarKeys("address", name);
const keypair = (name: string) => Keypair.fromSecret(stellarKeys("secret", name));

// ---------- site files (no network) ----------

export function stellarToml(f: DemoFoundation, account: string): string {
  return [
    `# SEP-1 stellar.toml of a Spare TESTNET demo foundation. Not a real charity.`,
    `VERSION = "2.0.0"`,
    `NETWORK_PASSPHRASE = "${PASSPHRASE}"`,
    `ACCOUNTS = ["${account}"]`,
    ``,
    `[DOCUMENTATION]`,
    `ORG_NAME = "${f.name}"`,
    `ORG_URL = "https://${f.website}"`,
    `ORG_DESCRIPTION = "Spare testnet demo foundation, operated by the Spare builder to show the approval flow. Not a registered non-profit."`,
    ``,
  ].join("\n");
}

export function evidenceJson(f: DemoFoundation): string {
  const evidence = {
    spare_evidence: 1,
    name: f.name,
    legal_record: POLICY_DEMO,
    contact: `https://${f.website}/`,
    demo: true,
  };
  return `${JSON.stringify(evidence, null, 2)}\n`;
}

function indexHtml(f: DemoFoundation): string {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>${f.name}</title>
<meta name="robots" content="noindex"></head>
<body><h1>${f.name}</h1>
<p>Fundación demo de Spare en <strong>testnet</strong>. No es una organización real ni recibe donaciones reales.</p>
<p>Spare testnet demo foundation. Not a real charity; it receives no real donations.</p>
<p><a href="https://donatespare.xyz/">donatespare.xyz</a></p></body></html>
`;
}

function writeSite() {
  for (const f of DEMO) {
    const account = publicKey(f.key);
    const dir = `${SITE_DIR}/${f.slug}`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/stellar.toml`, stellarToml(f, account));
    writeFileSync(`${dir}/spare-evidence.json`, evidenceJson(f));
    writeFileSync(`${dir}/index.html`, indexHtml(f));
    console.log(`${f.website}: ${dir}/ (account ${account}, evidence ${sha256Hex(Buffer.from(evidenceJson(f)))})`);
  }
  console.log(`\nDeploy apps/demo-foundations (its vercel.json serves them per host) before "run".`);
}

// ---------- network helpers ----------

async function guard() {
  const root = (await (await fetch(HORIZON)).json()) as { network_passphrase: string };
  const net = await soroban.getNetwork();
  if (root.network_passphrase !== PASSPHRASE || net.passphrase !== PASSPHRASE || Networks.TESTNET !== PASSPHRASE) {
    throw new Error("Refusing to run: endpoints are not testnet");
  }
}

async function ensureFunded(account: string) {
  try {
    await horizon.loadAccount(account);
  } catch {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${account}`);
    if (!r.ok) throw new Error(`friendbot ${r.status} for ${account}`);
    console.log(`funded ${account}`);
  }
}

/** Sign with every given key that is currently a signer of `source` with weight > 0; refuse below threshold. */
async function signAs(tx: Transaction, source: string, keys: Keypair[]) {
  const acct = await horizon.loadAccount(source);
  const weights = new Map(acct.signers.map((s) => [s.key, s.weight]));
  const usable = keys.filter((k) => (weights.get(k.publicKey()) ?? 0) > 0);
  const total = usable.reduce((sum, k) => sum + (weights.get(k.publicKey()) ?? 0), 0);
  if (total < acct.thresholds.med_threshold) {
    throw new Error(`${source}: local keys reach weight ${total}, medium threshold is ${acct.thresholds.med_threshold}`);
  }
  tx.sign(...usable);
}

/**
 * 2-of-3 admin: three signers of weight 1 (two local keys and a wallet account), every threshold at 2,
 * master key weight 0. Applied only while the master key still signs; never changes a configured account.
 */
async function ensureMultisig(admin: Keypair, signers: string[]) {
  const acct = await horizon.loadAccount(admin.publicKey());
  const master = acct.signers.find((s) => s.key === admin.publicKey())?.weight ?? 0;
  const ok =
    master === 0 &&
    signers.every((k) => acct.signers.some((s) => s.key === k && s.weight === 1)) &&
    acct.signers.filter((s) => s.weight > 0).length === signers.length &&
    acct.thresholds.low_threshold === ADMIN_THRESHOLD &&
    acct.thresholds.med_threshold === ADMIN_THRESHOLD &&
    acct.thresholds.high_threshold === ADMIN_THRESHOLD;
  if (ok) return console.log(`admin ${admin.publicKey()}: already 2-of-3`);
  if (master === 0) throw new Error(`admin ${admin.publicKey()} is multisig with other signers; fix it by hand`);
  const b = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE });
  for (const key of signers) b.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: key, weight: 1 } }));
  b.addOperation(
    Operation.setOptions({
      masterWeight: 0,
      lowThreshold: ADMIN_THRESHOLD,
      medThreshold: ADMIN_THRESHOLD,
      highThreshold: ADMIN_THRESHOLD,
    }),
  );
  const tx = b.setTimeout(60).build();
  tx.sign(admin);
  const r = await horizon.submitTransaction(tx);
  console.log(`admin ${admin.publicKey()}: 2-of-3 set\n      ${link(r.hash)}`);
}

async function ensureUsdcTrustline(f: Keypair) {
  const acct = await horizon.loadAccount(f.publicKey());
  const has = acct.balances.some(
    (b) => "asset_code" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer,
  );
  if (has) return;
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .setTimeout(60)
    .build();
  tx.sign(f);
  await horizon.submitTransaction(tx);
}

/** Simulate, add a resource-fee margin, sign as `source` with `keys`, submit and wait. */
async function soroban_submit(source: string, op: xdr.Operation, keys: Keypair[], footprint?: xdr.SorobanTransactionData) {
  const builder = new TransactionBuilder(await soroban.getAccount(source), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(120);
  if (footprint) builder.setSorobanData(footprint);
  const raw = builder.build();
  const sim = await soroban.simulateTransaction(raw);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  sim.minResourceFee = (BigInt(sim.minResourceFee) + RESOURCE_FEE_MARGIN).toString();
  const tx = rpc.assembleTransaction(raw, sim).build();
  await signAs(tx, source, keys);
  const sent = await soroban.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`send ${sent.status} ${sent.hash}`);
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const r = await soroban.getTransaction(sent.hash);
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, returnValue: r.returnValue };
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`failed ${link(sent.hash)}`);
  }
  throw new Error(`not confirmed ${link(sent.hash)}`);
}

async function deploy(admin: string, keys: Keypair[]): Promise<string> {
  if (!existsSync(WASM)) throw new Error(`Build first: cargo build -p spare-foundations --release --target wasm32v1-none`);
  const wasm = readFileSync(WASM);
  const up = await soroban_submit(admin, Operation.uploadContractWasm({ wasm }), keys);
  console.log(`upload ${link(up.hash)}`);
  const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(sha256Hex(wasm), "hex") }));
  const extended = await soroban_submit(
    admin,
    Operation.extendFootprintTtl({ extendTo: CODE_TTL_LEDGERS }),
    keys,
    new SorobanDataBuilder().setReadOnly([code]).build(),
  );
  console.log(`code TTL extended to ${CODE_TTL_LEDGERS} ledgers ${link(extended.hash)}`);
  const created = await soroban_submit(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin),
      wasmHash: Buffer.from(sha256Hex(wasm), "hex"),
      salt: randomBytes(32),
      constructorArgs: [nativeToScVal(admin, { type: "address" })],
    }),
    keys,
  );
  if (!created.returnValue) throw new Error("deploy returned no contract id");
  const id = Address.fromScVal(created.returnValue).toString();
  console.log(`deploy ${id}\n      ${link(created.hash)}`);
  return id;
}

const str = (v: string) => nativeToScVal(v, { type: "string" });
const addr = (v: string) => nativeToScVal(v, { type: "address" });
const bytes32 = (hex: string) => nativeToScVal(Buffer.from(hex, "hex"));
const sym = (v: string) => nativeToScVal(v, { type: "symbol" });

// ---------- policy checks 1, 2, 3 and 5 (check 4 is the signer's) ----------

interface Check { n: 1 | 2 | 3 | 4 | 5; name: string; pass: boolean; result: string; details: string }

async function automatedChecks(f: DemoFoundation, account: string, appliedHash: string): Promise<Check[]> {
  const tomlUrl = `https://${f.website}/.well-known/stellar.toml`;
  let toml: Record<string, unknown> = {};
  try {
    const res = await fetch(tomlUrl, { redirect: "error" });
    if (res.ok) toml = parse(await res.text()) as Record<string, unknown>;
  } catch { /* recorded as failed below */ }
  const accounts = Array.isArray(toml["ACCOUNTS"]) ? (toml["ACCOUNTS"] as unknown[]) : [];
  const doc = (toml["DOCUMENTATION"] ?? {}) as Record<string, unknown>;
  const orgName = typeof doc["ORG_NAME"] === "string" ? doc["ORG_NAME"] : "";
  const orgUrl = typeof doc["ORG_URL"] === "string" ? doc["ORG_URL"] : "";
  let orgHost = "";
  try { orgHost = new URL(orgUrl).host; } catch { /* empty */ }

  const acct = await horizon.loadAccount(account);
  const line = acct.balances.find(
    (b) => "asset_code" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer,
  );
  const authorized = !!line && "is_authorized" in line && line.is_authorized === true;

  let evidence = { pass: false, details: "" };
  try {
    const e = await fetchEvidence(f.website);
    evidence = { pass: e.cors && e.hash === appliedHash, details: `${e.url}; served ${e.hash}; CORS * ${e.cors ? "yes" : "no"}` };
  } catch (err) {
    evidence = { pass: false, details: String(err) };
  }

  const r = (pass: boolean) => (pass ? "pass" : "fail");
  const c1 = accounts.includes(account);
  const c5 = orgName === f.name && orgHost === f.website;
  return [
    { n: 1, name: "Domain-verified (`ACCOUNTS` lists the account)", pass: c1, result: r(c1), details: tomlUrl },
    { n: 2, name: "Authorized USDC trustline", pass: authorized, result: r(authorized), details: `USDC:${USDC.issuer}` },
    { n: 3, name: "Evidence served with CORS `*`, hash matches", pass: evidence.pass, result: r(evidence.pass), details: evidence.details },
    { n: 4, name: "Public legal record, name matches", pass: true, result: "demo: no legal record", details: `Spare testnet demo foundation (${POLICY_DEMO})` },
    { n: 5, name: "`ORG_NAME` / `ORG_URL` match", pass: c5, result: r(c5), details: `ORG_NAME "${orgName}", ORG_URL "${orgUrl}"` },
  ];
}

function writeNote(f: DemoFoundation, d: Decision, contractId: string, account: string, evidenceHash: string, checks: Check[]): string {
  const date = new Date().toISOString().slice(0, 10);
  const dir = `decisions/${account}`;
  mkdirSync(dir, { recursive: true });
  let path = `${dir}/${date}.md`;
  for (let i = 2; existsSync(path); i++) path = `${dir}/${date}-${i}.md`;
  const reason = d.kind === "approve" ? "none" : d.reason;
  const rows = checks.map((c) => `| ${c.n} | ${c.name} | ${c.result} | ${c.details} |`).join("\n");
  const notes = d.kind === "approve" ? "Seeded demo decision (scripts/testnet-seed)." : `${d.notes} Seeded demo decision (scripts/testnet-seed).`;
  const body = `# Decision: ${d.kind} — ${f.name}

- Network: testnet
- Contract: ${contractId}
- Account: ${account}
- Name: ${f.name}
- Website: ${f.website}
- Evidence hash: ${evidenceHash}
- Decision: ${d.kind}
- Reason code: ${reason}
- Date (UTC): ${date}

## Checks (docs/approval-policy.md)

| # | Check | Result | Details |
|---|---|---|---|
${rows}

## Notes

${notes}
`;
  writeFileSync(path, body);
  return path;
}

// ---------- run ----------

async function run() {
  await guard();
  const wallet = process.env.SPARE_WALLET_SIGNER ?? "";
  if (!StrKey.isValidEd25519PublicKey(wallet)) {
    throw new Error("Set SPARE_WALLET_SIGNER to the wallet account's G... public key (the third admin signer)");
  }
  const admin = keypair(ADMIN_KEY);
  const signers = SIGNER_KEYS.map(keypair);
  const adminKeys = [admin, ...signers];
  const out: string[] = [];

  await ensureFunded(admin.publicKey());
  await ensureMultisig(admin, [...signers.map((k) => k.publicKey()), wallet]);
  const contractId = await deploy(admin.publicKey(), adminKeys);
  const contract = new Contract(contractId);
  out.push(`contract  ${contractId}  https://stellar.expert/explorer/testnet/contract/${contractId}`);
  out.push(`admin     ${admin.publicKey()} (2 of 3: ${signers.map((k) => k.publicKey()).join(", ")}, wallet ${wallet})`);

  for (const f of DEMO) {
    const fk = keypair(f.key);
    const account = fk.publicKey();
    await ensureFunded(account);
    await ensureUsdcTrustline(fk);
    const evidence = await fetchEvidence(f.website);
    const applied = await soroban_submit(
      account,
      contract.call("apply", addr(account), str(f.name), str(f.website), bytes32(evidence.hash)),
      [fk],
    );
    out.push(`apply     ${f.name}  ${link(applied.hash)}`);

    for (const d of f.decisions) {
      const checks = await automatedChecks(f, account, evidence.hash);
      if (d.kind === "approve" && !checks.every((c) => c.pass)) {
        const failed = checks.filter((c) => !c.pass).map((c) => `${c.n} (${c.details})`).join("; ");
        throw new Error(`${f.name}: not approving, checks failed: ${failed}`);
      }
      const note = writeNote(f, d, contractId, account, evidence.hash, checks);
      const noteHash = sha256Hex(readFileSync(note));
      const args = d.kind === "approve"
        ? [addr(account), bytes32(noteHash)]
        : [addr(account), sym(d.reason), bytes32(noteHash)];
      // Admin is the transaction source: the two local signers sign the envelope (2 of 3).
      const decided = await soroban_submit(admin.publicKey(), contract.call(d.kind, ...args), signers);
      out.push(`${d.kind.padEnd(9)} ${f.name}  ${link(decided.hash)}\n          note ${note} (${noteHash})`);
    }
  }

  console.log(`\n${out.join("\n")}`);
  console.log(`\nUpdate the README Testnet section with the contract id, and commit the decision notes.`);
}

// ---------- decisions ----------

/** Read-only call: simulate and return the native value. */
async function read(contract: Contract, source: string, fn: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(await soroban.getAccount(source), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(contract.call(fn, ...args))
    .setTimeout(60)
    .build();
  const sim = await soroban.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${fn}: simulation failed`);
  return scValToNative(sim.result.retval);
}

async function decisions(contractId: string) {
  await guard();
  if (!StrKey.isValidContract(contractId)) throw new Error("usage: run.mts decisions <CONTRACT_ID>");
  const contract = new Contract(contractId);
  const admin = keypair(ADMIN_KEY).publicKey();
  const signers = SIGNER_KEYS.map(keypair);
  const f = DEMO[0]!;
  const fk = keypair(f.key);
  const account = fk.publicKey();
  const temp = signers[0]!; // holds the admin role for two transactions during the rotation
  const step = (name: string, hash: string, extra = "") => console.log(`${name.padEnd(14)} ${link(hash)}${extra}`);

  const giveBack = async () => {
    step("propose_admin", (await soroban_submit(temp.publicKey(), contract.call("propose_admin", addr(admin)), [temp])).hash);
    step("accept_admin", (await soroban_submit(admin, contract.call("accept_admin"), signers)).hash, "  back to the 2-of-3 admin");
  };
  const current = await read(contract, account, "admin");
  if (current === temp.publicKey()) await giveBack(); // an earlier run stopped halfway
  else if (current !== admin) throw new Error(`contract admin is ${String(current)}, not ${admin}`);

  const evidence = await fetchEvidence(f.website);
  const status = async () => ((await read(contract, account, "get", addr(account))) as { status?: unknown[] } | undefined)?.status?.[0];
  const apply = async () => {
    const op = contract.call("apply", addr(account), str(f.name), str(f.website), bytes32(evidence.hash));
    step("apply", (await soroban_submit(account, op, [fk])).hash);
  };
  const decide = async (d: Decision) => {
    const checks = await automatedChecks(f, account, evidence.hash);
    if (d.kind === "approve" && !checks.every((c) => c.pass)) throw new Error(`${f.name}: not approving, a check failed`);
    const note = writeNote(f, d, contractId, account, evidence.hash, checks);
    const hash = bytes32(sha256Hex(readFileSync(note)));
    const args = d.kind === "approve" ? [addr(account), hash] : [addr(account), sym(d.reason), hash];
    step(d.kind, (await soroban_submit(admin, contract.call(d.kind, ...args), signers)).hash, `  ${note}`);
  };

  if ((await status()) !== "Approved") {
    if ((await status()) !== "Pending") await apply();
    await decide({ kind: "approve" });
  }
  await decide({ kind: "suspend", reason: "R06", notes: "The demo foundation asked to be suspended, to show the call." });
  await apply();
  await decide({ kind: "reject", reason: "R07", notes: "Rejected only to show the call; the checks above are the real results." });
  step("withdraw", (await soroban_submit(account, contract.call("withdraw", addr(account)), [fk])).hash);
  await apply();
  await decide({ kind: "approve" });

  await ensureFunded(temp.publicKey());
  step("propose_admin", (await soroban_submit(admin, contract.call("propose_admin", addr(temp.publicKey())), signers)).hash);
  step("accept_admin", (await soroban_submit(temp.publicKey(), contract.call("accept_admin"), [temp])).hash);
  await giveBack();

  if ((await status()) !== "Approved" || (await read(contract, account, "admin")) !== admin) throw new Error("unexpected final state");
  console.log(`\nDone: ${f.name} is Approved and the admin is ${admin}. Commit the new decision notes.`);
}

const cmd = process.argv[2];
if (cmd === "site") writeSite();
else if (cmd === "run") await run();
else if (cmd === "decisions") await decisions(process.argv[3] ?? "");
else {
  console.error("usage: tsx scripts/testnet-seed/run.mts site | run | decisions <CONTRACT_ID>");
  process.exit(2);
}
