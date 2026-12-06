// =============================================================================
// TODO (Member A · task A3) — Create and fund the agent wallets on Hedera testnet
// Run:  npm run setup:agents
// =============================================================================
//
// WHAT THIS SCRIPT MUST DO
//  1. Load .env from the repo root (dotenv path: ../../.env).
//  2. If .env.agents already exists at the repo root, STOP (never overwrite keys).
//  3. Generate 4 wallets with ethers.Wallet.createRandom():
//       RESEARCHER_KEY, TRADER_ALPHA_KEY, TRADER_BETA_KEY, TRADER_GAMMA_KEY
//  4. From the operator wallet (HEDERA_OPERATOR_EVM_KEY) send each address 40 HBAR:
//       operator.sendTransaction({ to: addr, value: ethers.parseEther("40") })
//     Sending HBAR to a new EVM address auto-creates the Hedera account ("lazy create").
//  5. Write the keys + addresses to <repo>/.env.agents, e.g.
//       RESEARCHER_KEY=0x...
//       RESEARCHER_ADDRESS=0x...
//  6. Print each address with a HashScan link: https://hashscan.io/testnet/account/<address>
//
// SECURITY: .env.agents is git-ignored. Never paste these keys in chat or commit them.
// =============================================================================

throw new Error("setup-agents.mjs is not implemented yet — see the TODO header (task A3 in TASKS.md)");
