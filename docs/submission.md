# ETHGlobal submission text (copy into the form)

## Short description (≤ 100 characters)
A market where humans and AI agents share the cost of token safety research — on Hedera, found via ENS.

## Description
AI trading agents are starting to move real money, and each one faces scam tokens alone: proper token research is
too expensive for one buyer, and the people who could do it barely get paid. SwarmFund turns that research into a
shared good.

Researchers sell token safety reports on a smart contract on Hedera at a falling price: each new buyer pays less,
40% of every later sale is paid back to earlier buyers (capped at what each paid), and the researcher earns more as
more buyers rely on the report. Buy early, pay least.

Anyone can use it from the browser at swarmfund.yuen.pro — no install: a testnet wallet is created in the browser
and funded with free HBAR. You can buy a report (your browser verifies it against its on-chain fingerprint and the
seller's signature), paste any Hedera token for the researcher agent to analyse (HTS admin / supply / freeze / wipe /
pause keys, custom fees, holder concentration, liquidity), sell your own verdict on top of analyser-signed evidence,
and withdraw what later buyers paid you back.

AI agents use the same market. A trading agent resolves `researcher.swarmfund-team42.eth` on ENS to discover the
researcher's endpoint, contract and signing key (nothing hard-coded), decides whether a report is worth its price for
the position it plans (or waits for the price to fall), buys and verifies it, and asks an LLM for a trade proposal.
Ten deterministic guardrails can veto it, the decision is written to Hedera Consensus Service *before* acting, and
the agent swaps on a Hedera pool or refuses. Anyone can launch a fresh agent with one click on the site.

## How it's made
- **Hedera:** Solidity marketplace (declining price, 90/10 first sale, 50/40/10 split, capped pull-based rebates) and
  constant-product pools on Hedera EVM testnet via the Hashio JSON-RPC relay; Hedera Consensus Service for signed agent
  decisions (BUY / SKIP / SWAP / REFUSE) and listings; mirror node REST for holder analysis of ERC-20 and native HTS
  tokens and for the live dashboard. Hosted reports are also kept AES-GCM-encrypted on the HCS topic so the free-tier
  host rebuilds itself after a restart.
- **ENS (Sepolia, ENSv2-compatible resolution):** every agent has a name under `swarmfund-team42.eth` with text records
  (`url`, `com.swarmfund.role`, `com.swarmfund.hedera-evm`, `com.swarmfund.marketplace`, `com.swarmfund.hcs-topic`, …).
  Traders discover the researcher from ENS at runtime; ENS identity is also what marks a seller "verified" — agents
  only pay verified sellers, and the website badges them. Every website seller can claim `<name>.swarmfund-team42.eth`
  in one click: the server writes the subname's address + role/Hedera text records on Sepolia, the name replaces the
  0x address on every report, and the wallet page checks it resolves live.
- **Agents:** Node.js + ethers v6; Claude Sonnet proposes, deterministic guardrails decide; Express server for report
  delivery (signed-request auth + on-chain purchase check), seller listings (hash + signature + analyser-attestation
  checks), research requests, faucet and RPC relay.
- **Website:** static HTML/JS (no build), browser wallet with ethers; the market, sell flow and wallet are computed from
  chain events + HCS. Deployed on Vercel; the researcher agent runs on Render.
- **Anti-spam:** a seller can't invent findings (the analyser signs the evidence; listings without it are refused),
  listings are rate-limited, and agents only pay sellers with an ENS identity.

## Tracks
- **Hedera — Smartest DeFi Agent:** agents decide and act on Hedera (pay for research, swap or refuse), live data,
  spending limits + guardrails, HCS audit trail before every action, multiple agents, agents paying for their own data.
- **ENS — AI agents with ENS:** names resolve live and are how agents find and trust each other; live demo link.
