// LLM reasoning. The model *proposes*; deterministic guardrails decide.
// No API key? Set AI_MODE=rules to run a clearly-labelled rules-only mode.

const SYSTEM = `You are an autonomous DeFi trading agent on Hedera testnet.
You bought a token due-diligence report from a researcher agent. Decide whether to execute the proposed swap.
Weigh the report's risk findings, live market data and your policy. Be conservative with user funds.
Reply with ONLY a JSON object: {"action":"SWAP"|"REFUSE","confidence":0-1,"reasoning":"<=60 words"}`;

function extractJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`model did not return JSON: ${text.slice(0, 200)}`);
  const d = JSON.parse(m[0]);
  if (!["SWAP", "REFUSE"].includes(d.action)) throw new Error(`invalid action ${d.action}`);
  return d;
}

async function anthropic(prompt) {
  const model = process.env.AI_MODEL || "claude-sonnet-5-5";
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({ model, max_tokens: 300, system: SYSTEM, messages: [{ role: "user", content: prompt }] }),
  });
  if (!r.ok) throw new Error(`Anthropic API ${r.status}: ${await r.text()}`);
  const j = await r.json();
  return { ...extractJson(j.content.map((c) => c.text || "").join("")), model };
}

async function openai(prompt) {
  const model = process.env.OPENAI_MODEL;
  if (!model) throw new Error("Set OPENAI_MODEL when using OPENAI_API_KEY");
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }] }),
  });
  if (!r.ok) throw new Error(`OpenAI API ${r.status}: ${await r.text()}`);
  const j = await r.json();
  return { ...extractJson(j.choices[0].message.content), model };
}

function rulesOnly({ report }) {
  const action = report.riskLevel === "LOW" ? "SWAP" : "REFUSE";
  return {
    action,
    confidence: 1,
    reasoning: `Rules-only mode (no LLM configured): risk level ${report.riskLevel} → ${action}.`,
    model: "rules-only (no LLM)",
  };
}

export async function decide({ report, market, policy }) {
  const prompt = JSON.stringify({ report: { riskLevel: report.riskLevel, riskScore: report.riskScore, findings: report.findings, metrics: report.metrics }, market, policy }, null, 2);
  if (process.env.ANTHROPIC_API_KEY) return anthropic(prompt);
  if (process.env.OPENAI_API_KEY) return openai(prompt);
  if (process.env.AI_MODE === "rules") return rulesOnly({ report });
  throw new Error("No LLM configured. Set ANTHROPIC_API_KEY (or OPENAI_API_KEY + OPENAI_MODEL), or AI_MODE=rules.");
}

/** Optional: researcher uses the LLM to write a short summary of the deterministic findings. */
export async function summarize(metrics, findings, riskLevel) {
  if (!process.env.ANTHROPIC_API_KEY) return `${riskLevel} risk. ${findings.join(" ")}`;
  const model = process.env.AI_MODEL || "claude-sonnet-5-5";
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model, max_tokens: 200,
      messages: [{ role: "user", content: `Write a 2-sentence due-diligence summary for token ${metrics.symbol}. Risk: ${riskLevel}. Findings: ${findings.join(" ")} Do not add facts.` }],
    }),
  });
  if (!r.ok) return `${riskLevel} risk. ${findings.join(" ")}`;
  const j = await r.json();
  return j.content.map((c) => c.text || "").join("").trim();
}
