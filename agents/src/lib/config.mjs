// Shared configuration for every SwarmFund agent.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { ethers } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "../../..");          // repo root (.env lives here)
export const AGENTS_DIR = path.resolve(__dirname, "../..");     // agents/ (data/ lives here)
export const SHARED_DIR = path.join(ROOT, "shared");
dotenv.config({ path: path.join(ROOT, ".env") });
// .env.agents is the team-shared file (agent keys, ENS names, tunnel URL). It wins over .env so a
// placeholder left in someone's .env (e.g. RESEARCHER_ENS=...yourteam.eth) can't break discovery.
dotenv.config({ path: path.join(ROOT, ".env.agents"), override: true });

export const HEDERA_CHAIN_ID = 296n; // testnet only — mainnet execution is refused
export const HEDERA_RPC_URL = process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api";
export const MIRROR_URL = process.env.HEDERA_MIRROR_URL || "https://testnet.mirrornode.hedera.com";
export const SEPOLIA_RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

export function env(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing environment variable ${name} (see .env.example)`);
  }
  return v;
}

export function hederaProvider() {
  return new ethers.JsonRpcProvider(HEDERA_RPC_URL, Number(HEDERA_CHAIN_ID), { staticNetwork: true, cacheTimeout: -1 });
}

export function sepoliaProvider() {
  return new ethers.JsonRpcProvider(SEPOLIA_RPC_URL, 11155111, { staticNetwork: true, cacheTimeout: -1 });
}

export function normalizeKey(k) {
  return k.startsWith("0x") ? k : `0x${k}`;
}

export function hederaWallet(envName) {
  return new ethers.Wallet(normalizeKey(env(envName)), hederaProvider());
}

export function loadDeployment() {
  const p = path.join(SHARED_DIR, "deployments", "hedera-testnet.json");
  if (!fs.existsSync(p)) throw new Error("shared/deployments/hedera-testnet.json not found — Member A runs `npm run deploy` first");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

/** ABIs are exported to shared/abi/ by `npm run compile` so agents never need Hardhat. */
export function loadAbi(name) {
  const p = path.join(SHARED_DIR, "abi", `${name}.json`);
  if (!fs.existsSync(p)) throw new Error(`shared/abi/${name}.json not found — run \`npm run compile\``);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

// --- Hedera units -----------------------------------------------------------
// Inside Hedera smart contracts msg.value is in tinybars (1 HBAR = 1e8).
// Through the JSON-RPC relay, transaction `value` is sent in weibars (1 HBAR = 1e18).
export const TINYBAR_PER_HBAR = 100_000_000n;
export const WEIBAR_PER_TINYBAR = 10_000_000_000n;
export const hbarToTinybar = (hbar) => BigInt(Math.round(Number(hbar) * 1e8));
export const tinybarToWeibar = (t) => BigInt(t) * WEIBAR_PER_TINYBAR;
export const tinybarToHbar = (t) => Number(BigInt(t)) / 1e8;

export const hashscanTx = (hash) => `https://hashscan.io/testnet/transaction/${hash}`;
export const hashscanContract = (addr) => `https://hashscan.io/testnet/contract/${addr}`;

/**
 * fetch that retries tunnel hiccups: free tunnels answer 408/502 (or drop) a cold request.
 * Real answers from the server (2xx, and 4xx such as 401/402) are returned at once, never retried.
 */
export async function fetchRetry(url, opts, { tries = 6, waitMs = 2500 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, opts);
      if ((r.status !== 408 && r.status < 500) || i === tries) return r;
    } catch (e) {
      if (i === tries) throw e;
    }
    await new Promise((s) => setTimeout(s, waitMs));
  }
}

export const log = (agent, msg, extra) =>
  console.log(`[${new Date().toISOString().slice(11, 19)}] [${agent}] ${msg}`, extra ?? "");

/** Run async jobs for one key strictly one after another (e.g. every tx from one wallet → no nonce clashes). */
const _lanes = new Map();
export function serial(key, fn) {
  const next = (_lanes.get(key) ?? Promise.resolve()).then(fn, fn);
  _lanes.set(key, next.catch(() => {}));
  return next;
}
