// Make the market look like a market before recording / judging: three agents with different budgets
// trade a few tokens, so reports have buyers, prices have fallen and earlier buyers have been paid back.
// Runs the real trader flow (ENS → worth it? → buy → verify → AI → guardrails → HCS → swap/refuse).
//   npm run seed             (≈ 5–8 min, ≈ 60 HBAR across the agent wallets)
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TRADER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "trader.mjs");
const WITHDRAW = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "withdraw.mjs");
// Order matters: alpha buys first, beta second, gamma (small plan) skips at 8 and buys later at 6.
const RUNS = [
  ["alpha", "SAFE"], ["beta", "SAFE"], ["gamma", "SAFE"], ["alpha", "ORBT"], ["beta", "ORBT"],
  ["alpha", "TPEPE"], ["beta", "EXM"], ["gamma", "KELP"], ["gamma", "SAFE"],
];

const run = (file, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [file, ...args], { stdio: "inherit" });
  p.on("close", resolve);
});

for (const [agent, token] of RUNS) {
  console.log(`\n=== ${agent} → ${token} ===`);
  const code = await run(TRADER, ["--agent", agent, "--token", token]);
  if (code !== 0) console.log(`(${agent} on ${token} stopped — continuing)`);
}
console.log("\n=== alpha withdraws its rebates ===");
await run(WITHDRAW, ["--key", "TRADER_ALPHA_KEY"]);
console.log("\n✅ Market seeded. Open the site: reports have buyers, rebates show in the charts and the HCS feed.");
