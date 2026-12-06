// Task A4 — Create the HCS topic the agents write their decisions to.
// Run from the repo root:  npm run setup:hcs   (after npm run deploy)
import out from "./lib/output.cjs";
import { createTopic } from "../../agents/src/lib/hcs.mjs";

const dep = out.readDeployment();
if (!dep) throw new Error("Run `npm run deploy` first (shared/deployments/hedera-testnet.json is missing)");

if (dep.hcsTopic && !process.argv.includes("--new")) {
  console.log(`HCS topic already exists: ${dep.hcsTopic} (${out.hashscan("topic", dep.hcsTopic)}). Use --new to create another.`);
  process.exit(0);
}

const topicId = await createTopic("SwarmFund agent decision log");
dep.hcsTopic = topicId;
out.writeDeployment(dep);
console.log(`✅ HCS topic ${topicId}  ${out.hashscan("topic", topicId)}`);
console.log("Member A setup complete → tell Member B to run `npm run setup:ens`");
process.exit(0);
