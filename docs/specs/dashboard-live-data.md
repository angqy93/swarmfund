# Spec: Live dashboard (Member C · C1–C3)

Status: ready-for-agent · Tracker: local file (no remote issue)

## Problem Statement

Judges and the demo video need to *see* SwarmFund working: reports being bought at falling prices, earlier
buyers receiving rebates, agents deciding to SWAP or REFUSE, and every agent identified by an ENS name.
Today the dashboard is an empty skeleton. The ENS prize additionally requires a public live demo URL with no
hard-coded values — every number on screen must come from the chain at view time.

## Solution

A static, build-free web page that reads three public sources directly from the browser and refreshes every
10 seconds:

- **Marketplace events** from the Hedera mirror node (published reports, purchases, rebates).
- **The HCS audit topic** from the Hedera mirror node (REPORT_PUBLISHED / DECISION / OUTCOME messages).
- **ENS records** from Sepolia (each agent's address, role, endpoint, Hedera address).

It shows four sections — economics, reports, live agent feed, ENS agents — and a clear "waiting for on-chain
data" state until the agents have acted. It can be dropped onto any static host as-is.

## User Stories

1. As a judge, I want to open one public URL and see the system's live state, so that I can verify the project works without running anything.
2. As a judge, I want every figure to come from the chain, so that I can trust nothing is mocked.
3. As a judge, I want to see total HBAR paid by buyers, so that I understand the market's size.
4. As a judge, I want to see total researcher revenue, so that I see the researcher earns more as adoption grows.
5. As a judge, I want to see total rebates paid to earlier buyers, so that I see the cost-sharing mechanism working.
6. As a judge, I want to see the protocol fee total, so that the money split is fully accounted for.
7. As a judge, I want to see the number of purchases, so that I know how many agents bought research.
8. As a judge, I want to see the first buyer's net cost and percentage saved on the most-bought report, so that the core promise ("buy early, pay least") is visible in one number.
9. As a judge, I want a row per report with token symbol and risk level, so that I can tell which report is which.
10. As a judge, I want each report's current price and next purchase number, so that I see the price falling with every sale.
11. As a judge, I want to know whether a report has expired, so that I understand why it can no longer be bought.
12. As a judge, I want each report's buyers listed in purchase order with paid / rebates earned / net cost, so that I can see exactly who benefited and by how much.
13. As a judge, I want buyers shown by their ENS name when it is verified, so that agents are identifiable rather than anonymous hex.
14. As a judge, I want HashScan links for publish and purchase transactions, so that I can verify each one independently.
15. As a judge, I want a live feed of agent messages from HCS, newest first, so that I can watch decisions as they happen.
16. As a judge, I want DECISION entries to show proposed action, final action, model, confidence and reasoning, so that I understand how the agent decided.
17. As a judge, I want refused decisions to list the failed guardrail checks, so that I see why a trade was blocked.
18. As a judge, I want OUTCOME entries to link the executed swap transaction, so that I can confirm the agent acted on-chain.
19. As a judge, I want each feed entry marked as signature-verified or unverified, so that I know whether it really came from the agent wallet it claims.
20. As a judge, I want an ENS card per agent with name, address, role, endpoint URL, Hedera address and description resolved live, so that I see ENS is the source of identity and discovery.
21. As a judge, I want an ENS name that doesn't resolve yet to show "not registered yet" instead of breaking the page, so that partial setup is still presentable.
22. As a viewer during the demo, I want the page to update itself every 10 seconds, so that new purchases appear without reloading.
23. As a viewer, I want a "last updated" indicator, so that I know the data is live.
24. As a viewer, I want each section to fail independently with a readable message, so that one slow source doesn't blank the whole page.
25. As a viewer, I want an empty-state message before any data exists, so that an empty contract doesn't look like a bug.
26. As a viewer on a projector, I want large, high-contrast numbers, so that the video and live demo are readable.
27. As a viewer, I want links to the marketplace contract and HCS topic on HashScan, so that I can explore beyond the dashboard.
28. As a team member, I want the page to read addresses only from the generated config, so that redeploys need no code changes.
29. As a team member, I want to deploy by uploading the dashboard folder alone, so that hosting takes minutes.
30. As a team member, I want the money logic covered by a test that reproduces the README's 10-buyer numbers, so that the dashboard and the pitch agree.
31. As anyone, I want text posted to the open HCS topic rendered safely, so that a malicious message cannot inject script into the page.

## Implementation Decisions

- **No build step, no new dependency.** Plain HTML/CSS/JS; ethers v6 is already loaded from a CDN by the page. Scripts are ES modules.
- **Two modules:**
  - **Model** (pure, no network, no ethers): turns plain decoded inputs into view data. Interface:
    - `buildReports(events, hcsEntries, nowSec)` → report rows sorted by id: report id, symbol, risk, score, researcher, current price, next purchase number, expired flag, publish tx, researcher revenue, protocol fee, and buyers in purchase order (address, purchase number, paid, rebates, net, tx).
    - `economics(reports)` → total paid, researcher revenue, rebates, protocol, purchases, and the first buyer of the most-bought report (paid, net, % saved) or null.
    - `decodeHcsMessage(mirrorMessage)` → `{ sequence, at, body, signature }` or null if the message isn't valid SwarmFund JSON.
    - `priceAt`, `hbar` (tinybar → HBAR text), `esc` (HTML escaping).
    - Events are plain objects: `{ name, reportId, tx, ...args }`, amounts as BigInt tinybars.
  - **App** (browser only): fetches, decodes with ethers, calls the model, renders, refreshes every 10 s.
- **Data sources:** marketplace events via the mirror node's contract-logs endpoint (paged, ascending), decoded with an ethers Interface built from human-readable event fragments embedded in the app — *not* from the shared ABI folder, so deploying the dashboard folder alone works. The Hashio RPC is not needed. HCS via the mirror node topic-messages endpoint. ENS via an ethers provider on the Sepolia public RPC. All three were checked to allow browser (CORS) access.
- **Money rules mirror the contract:** current price = `max(Pmin, P0 − step·(n−1))` with n = buyers + 1. Researcher revenue = sum of the purchase event's researcher share (the contract already adds rebate rounding/cap overflow into it before emitting). Rebates = sum of RebateCredited. Net cost = paid − rebates earned.
- **Risk and symbol are not on-chain** in the marketplace; they come from the researcher's HCS `REPORT_PUBLISHED` message, joined by report id. Missing → shown as "—".
- **The HCS topic has no submit key, so anyone can post.** All HCS text is HTML-escaped. Each entry's signature is checked (`verifyMessage(JSON.stringify(body), signature) === body.agent`) and marked verified/unverified.
- **ENS names are only displayed for an address when ENS confirms it:** an address is labelled with an ENS name only if that name's resolved address or `com.swarmfund.hedera-evm` record equals it. Self-claimed names in HCS messages are not trusted.
- **Config:** everything (mirror node, Sepolia RPC, marketplace, HCS topic, ENS names) is read from the generated config object. No addresses in code.
- **Refresh:** full re-fetch every 10 s. The data volume is tiny (a few reports, tens of messages).

## Testing Decisions

- Test external behaviour of the **model** only — given chain events and HCS messages, what the dashboard reports. No DOM or network tests; the app module is verified by loading the page.
- Key test: simulate the contract's 10-buyer sale as events and assert the README figures: 52 HBAR paid, 30 researcher, 16.80 rebates, 5.20 protocol, first buyer net 3.47 (≈65% saved).
- Also: risk/symbol joined from HCS by report id; current price/next purchase/expired; malformed HCS messages ignored; HTML escaping.
- Prior art: the agent tests use Node's built-in test runner with plain assertions; the dashboard test follows that style and is added to the root test command.

## Out of Scope

- Charts, historical price graphs, wallet connection or any write transactions.
- Incremental/streaming fetches, caching, pagination UI.
- Uniswap/SaucerSwap data; token balances and pool reserves.
- Hosting setup itself (the page just has to be host-agnostic).
- ENSv2-specific resolution beyond what ethers' standard resolver lookup does.

## Further Notes

- The contract is deployed but empty at the time of writing; the empty state will be the first thing seen.
- The demo runs within a 1-hour report-freshness window (trader guardrail), so the dashboard must pick up new purchases within one refresh.
- The ENS names in the config are placeholders until Member B runs ENS setup, which rewrites them.
