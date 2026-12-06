// One-click demo: a website visitor presses "Run an agent" and a brand-new trading agent
// (its own wallet, funded by the team's operator account) runs the real trader flow on
// Hedera testnet: ENS discovery → BUY/SKIP → verify → AI proposal → guardrails → HCS → swap/refuse.
// No visitor wallet is needed: the agent is the on-chain actor.
//
// Enabled with:  npm run researcher -- --demo   (optionally with --publish --republish-min 50)
// Safety: one run at a time, a cool-down between runs, a cap on total runs, a minimum operator balance.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import { AGENTS_DIR, env, hederaProvider, log, serial } from "./config.mjs";

const TRADER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "trader.mjs");
const STORE = path.join(AGENTS_DIR, "data", "visitors.json");
const PLANS = { small: 30, large: 100 }; // planned position in HBAR → research cap 15% = 4.5 / 15 HBAR
const MAX_LOG_LINES = 120;

/** Accept a raw hex key or a DER key from portal.hedera.com. */
export function operatorKey() {
  const k = [process.env.HEDERA_OPERATOR_EVM_KEY, process.env.HEDERA_OPERATOR_KEY]
    .map((v) => (v || "").trim().replace(/^0x/, ""))
    .find((v) => /^[0-9a-fA-F]+$/.test(v) && v.length >= 64);
  if (!k) throw new Error("demo needs HEDERA_OPERATOR_EVM_KEY to fund visitor agents");
  return `0x${k.slice(-64)}`;
}

/** What the visitor should see from one trader log line. */
export function classify(line) {
  if (/SKIPPED report/.test(line)) return "SKIP";
  if (/SWAP executed/.test(line)) return "SWAP";
  if (/REFUSED trade/.test(line)) return "REFUSE";
  if (/\berror:/.test(line)) return "ERROR";
  return null;
}

export function mountDemo(app, { tokens, vault = null }) {
  const cooldownSec = Number(env("DEMO_COOLDOWN_SEC", "60"));
  const maxRuns = Number(env("DEMO_MAX_RUNS", "40"));
  const fundHbar = env("DEMO_FUND_HBAR", "14");          // report (≤10) + trade (0.5) + gas
  const minOperatorHbar = Number(env("DEMO_MIN_OPERATOR_HBAR", "60"));
  const runTimeoutSec = Number(env("DEMO_RUN_TIMEOUT_SEC", "240"));
  const symbols = new Set(tokens.map((t) => t.symbol));

  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  const visitors = fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, "utf8")) : [];
  const saveVisitors = () => fs.writeFileSync(STORE, JSON.stringify(visitors, null, 2));
  const runs = new Map(); // id → run
  let current = null;
  let lastStart = 0;

  const status = () => ({
    enabled: true,
    busy: Boolean(current),
    currentRun: current?.id ?? null,
    cooldownSec: Math.max(0, Math.ceil(cooldownSec - (Date.now() - lastStart) / 1000)),
    runsLeft: Math.max(0, maxRuns - visitors.length),
    tokens: [...symbols],
    plans: PLANS,
  });

  app.use("/demo", (req, res, next) => {
    // localtunnel shows browsers a reminder page unless this header is allowed through CORS.
    res.set("access-control-allow-methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  app.get("/demo/status", (_, res) => res.json(status()));

  app.get("/demo/runs/:id", (req, res) => {
    const r = runs.get(req.params.id);
    if (!r) return res.status(404).json({ error: "unknown run" });
    res.json(r);
  });

  app.post("/demo/run", async (req, res) => {
    const token = String(req.query.token || "SAFE").toUpperCase();
    const plan = String(req.query.plan || "large");
    const st = status();
    if (!symbols.has(token)) return res.status(400).json({ error: `token must be one of ${[...symbols].join(", ")}` });
    if (!PLANS[plan]) return res.status(400).json({ error: "plan must be small or large" });
    if (st.busy) return res.status(429).json({ error: "another agent is running — watch it, then try again", ...st });
    if (st.cooldownSec > 0) return res.status(429).json({ error: `cooling down — try again in ${st.cooldownSec}s`, ...st });
    if (st.runsLeft <= 0) return res.status(429).json({ error: "demo budget used up — thanks for trying!", ...st });

    const n = visitors.length + 1;
    const name = `visitor${n}`;
    const run = {
      id: `${Date.now().toString(36)}-${n}`, agent: name, token, plan, plannedExposureHbar: PLANS[plan],
      state: "funding", outcome: null, address: null, lines: [], txs: [], startedAt: new Date().toISOString(),
    };
    current = run;
    lastStart = Date.now();
    runs.set(run.id, run);
    res.status(202).json(run);

    const push = (line) => {
      run.lines.push(line);
      if (run.lines.length > MAX_LOG_LINES) run.lines.shift();
      for (const m of line.matchAll(/https:\/\/hashscan\.io\/testnet\/transaction\/(0x[0-9a-fA-F]{64})/g)) run.txs.push(m[1]);
      run.outcome = classify(line) ?? run.outcome;
    };

    try {
      // 1. A fresh agent wallet, funded by the operator (sending HBAR to a new address creates the account).
      const operator = new ethers.Wallet(operatorKey(), hederaProvider());
      const opBal = Number(ethers.formatEther(await operator.provider.getBalance(operator.address)));
      if (opBal < minOperatorHbar) throw new Error(`operator balance too low (${opBal} HBAR) — demo paused`);
      const agent = ethers.Wallet.createRandom();
      visitors.push({ n, address: agent.address, key: agent.privateKey, at: run.startedAt, token, plan });
      saveVisitors(); // key saved locally before funding, so leftover HBAR is never lost mid-run
      // The run count survives a restart of the free host (address + time only — never the key).
      vault?.save("visitorrun", String(n), { n, address: agent.address, at: run.startedAt });
      run.address = agent.address;
      push(`new agent ${name} · wallet ${agent.address}`);
      // Same wallet as the website faucet: one transaction at a time, so nonces never clash.
      const fund = await serial(operator.address, async () => {
        const tx = await operator.sendTransaction({ to: agent.address, value: ethers.parseEther(fundHbar), gasLimit: 1_000_000 });
        await tx.wait();
        return tx;
      });
      push(`funded with ${fundHbar} HBAR — https://hashscan.io/testnet/transaction/${fund.hash}`);

      // 2. Run the real trader with its own key and the visitor's chosen plan.
      run.state = "running";
      const U = name.toUpperCase();
      const child = spawn(process.execPath, [TRADER, "--agent", name, "--token", token], {
        env: { ...process.env, [`TRADER_${U}_KEY`]: agent.privateKey, [`TRADER_${U}_EXPOSURE_HBAR`]: String(PLANS[plan]) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const onData = (buf) => String(buf).split(/\r?\n/).filter(Boolean)
        .forEach((l) => push(l.replace(/^\[[\d:]+\] \[[^\]]+\] /, "")));
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      // A hung network call must not leave the button "busy" for every later visitor.
      const killer = setTimeout(() => { push(`error: run took over ${runTimeoutSec}s — stopped`); child.kill(); }, runTimeoutSec * 1000);
      const code = await new Promise((resolve) => child.on("close", resolve));
      clearTimeout(killer);
      // 3. Return the agent's unused HBAR to the operator, so nothing is stranded if the host restarts later.
      try {
        const w = agent.connect(hederaProvider());
        const feeReserve = ethers.parseEther("0.15");
        const left = await w.provider.getBalance(agent.address);
        if (left > feeReserve) {
          const back = await w.sendTransaction({ to: operator.address, value: left - feeReserve, gasLimit: 30_000 });
          await back.wait();
          push(`returned ${Number(ethers.formatEther(left - feeReserve)).toFixed(2)} unused HBAR to the demo pool`);
        }
      } catch (e) { log("demo", `${name}: could not return unused HBAR (${e.shortMessage || e.message})`); }
      run.state = code === 0 ? "done" : "failed";
      if (code !== 0 && !run.outcome) run.outcome = "ERROR";
    } catch (e) {
      push(`error: ${e.shortMessage || e.message}`);
      run.state = "failed";
      run.outcome = "ERROR";
    } finally {
      run.finishedAt = new Date().toISOString();
      current = null;
      log("demo", `${name} ${token}/${plan} → ${run.outcome} (${run.state})`);
    }
  });

  log("demo", `one-click demo enabled: ${maxRuns - visitors.length} runs left, ${cooldownSec}s cool-down, ${fundHbar} HBAR per agent`);
  return {
    /** After the vault restore: keep counting runs (and naming visitors) where we left off before a restart. */
    restore(restored) {
      const known = new Set(visitors.map((v) => v.address));
      const back = Object.values(restored.visitorrun ?? {}).filter((v) => v?.address && !known.has(v.address));
      if (!back.length) return;
      visitors.push(...back);
      visitors.sort((a, b) => a.n - b.n);
      saveVisitors();
      log("demo", `restored ${back.length} earlier run(s) — ${Math.max(0, maxRuns - visitors.length)} runs left`);
    },
  };
}
