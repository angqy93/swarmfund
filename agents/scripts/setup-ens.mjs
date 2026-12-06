// B1 — Register agent identities on ENS (Sepolia, ENSv2).
// Run:  npm run setup:ens       (re-run any time, e.g. after RESEARCHER_PUBLIC_URL changes)
// Prereq: register ENS_PARENT_NAME in the ENS app on Sepolia with the SEPOLIA_PRIVATE_KEY wallet.
//
// How it works (ENSv2): the app gives every registered name its own PermissionedResolver, owned by
// the registrant. Subnames without their own registry fall back to the parent's resolver, so we only
// write records for researcher./alpha./beta./gamma.<parent> into that resolver — no extra contracts.
// Contract addresses are never hard-coded: ethers finds the resolver through the Universal Resolver.
import { createRequire } from "node:module";
import { ethers } from "ethers";
import { env, sepoliaProvider, normalizeKey, loadDeployment } from "../src/lib/config.mjs";
import { ENS_KEYS, resolveAgent } from "../src/lib/ens.mjs";

const { writeDashboardConfig } = createRequire(import.meta.url)("../../contracts/scripts/lib/output.cjs");

const parent = env("ENS_PARENT_NAME");
const wallet = new ethers.Wallet(normalizeKey(env("SEPOLIA_PRIVATE_KEY")), sepoliaProvider());
const dep = loadDeployment();
const url = env("RESEARCHER_PUBLIC_URL");
if (url.includes("localhost")) console.warn(`⚠ RESEARCHER_PUBLIC_URL is ${url} — traders elsewhere can't reach it (task B3). Re-run after setting a public URL.`);

const parentResolver = await wallet.provider.getResolver(parent);
if (!parentResolver) throw new Error(`${parent} has no resolver on Sepolia — register it in the ENS app first`);
console.log(`${parent} → resolver ${parentResolver.address} (signer ${wallet.address})`);

const resolver = new ethers.Contract(parentResolver.address, [
  "function multicall(bytes[] calls) returns (bytes[])",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function setText(bytes name, string key, string value)",
], wallet);

const common = { [ENS_KEYS.chain]: "hedera-testnet:296", [ENS_KEYS.hcsTopic]: dep.hcsTopic };
const agents = [
  { label: "researcher", address: env("RESEARCHER_ADDRESS"), texts: {
    [ENS_KEYS.role]: "researcher", [ENS_KEYS.url]: url, [ENS_KEYS.marketplace]: dep.marketplace,
    [ENS_KEYS.covers]: "token-due-diligence",
    [ENS_KEYS.description]: "SwarmFund researcher: signed token risk reports, sold on Hedera with buyer rebates" } },
  ...["alpha", "beta", "gamma"].map((label) => ({ label, address: env(`TRADER_${label.toUpperCase()}_ADDRESS`), texts: {
    [ENS_KEYS.role]: "trader",
    [ENS_KEYS.description]: `SwarmFund trader ${label}: buys shared research, LLM proposes, guardrails decide, audited on HCS` } })),
];

for (const a of agents) {
  const name = `${a.label}.${parent}`;
  const dns = ethers.dnsEncode(name, 255);
  const texts = { ...common, [ENS_KEYS.hederaEvm]: a.address, ...a.texts };
  const calls = [
    resolver.interface.encodeFunctionData("setAddress", [dns, 60, a.address]), // coin 60 = ETH/EVM address
    ...Object.entries(texts).map(([k, v]) => resolver.interface.encodeFunctionData("setText", [dns, k, v])),
  ];
  const tx = await resolver.multicall(calls);
  await tx.wait();
  console.log(`✓ ${name}: ${calls.length} records — https://sepolia.etherscan.io/tx/${tx.hash}`);
}

// Self-check: every name must resolve live to the records we just wrote.
for (const a of agents) {
  const p = await resolveAgent(`${a.label}.${parent}`);
  if (p.address.toLowerCase() !== a.address.toLowerCase() || p.role !== a.texts[ENS_KEYS.role])
    throw new Error(`${p.name} resolves wrong: ${JSON.stringify(p)}`);
  console.log(`✓ resolves ${p.name} → ${p.address} role=${p.role}${p.url ? ` url=${p.url}` : ""}`);
}

writeDashboardConfig(dep); // ensNames are derived from ENS_PARENT_NAME
console.log("updated dashboard/config.js → ensNames");
