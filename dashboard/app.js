// =============================================================================
// TODO (Member C · tasks C1–C2) — Fill the dashboard with LIVE data only.
// ENS prize rule: no hard-coded values. Everything below must come from the chain.
// =============================================================================
const cfg = window.SWARMFUND_CONFIG;

// Contract events to read (ABI: ../shared/abi/SwarmFundMarketplace.json — or paste the event fragments):
//   ReportPublished(uint256 indexed reportId, address indexed researcher, bytes32 contentHash, uint256 initialPrice, uint256 minPrice, uint256 priceStep, uint64 expiresAt, string uri)
//   ReportPurchased(uint256 indexed reportId, address indexed buyer, uint32 purchaseNumber, uint256 price, uint256 researcherShare, uint256 rebatePool, uint256 protocolShare)
//   RebateCredited(uint256 indexed reportId, address indexed buyer, uint256 amount)
// Amounts are TINYBARS → divide by 1e8 for HBAR.

async function loadEconomics() {
  // TODO: provider = new ethers.JsonRpcProvider(cfg.hederaRpc)
  //       contract.queryFilter("ReportPurchased", cfg.deployBlock) etc.
  //       If Hashio limits the block range, query in chunks, or use the mirror node:
  //       `${cfg.mirrorNode}/api/v1/contracts/${cfg.marketplace}/results/logs?order=asc&limit=100`
  //       Render: total researcher revenue, total rebates, #buyers, first buyer net cost.
}

async function loadFeed() {
  // TODO: fetch(`${cfg.mirrorNode}/api/v1/topics/${cfg.hcsTopic}/messages?order=desc&limit=25`)
  //       each message: base64 → JSON { v, body, signature }; show body.type, body.action,
  //       body.symbol, body.reason; link tx → https://hashscan.io/testnet/transaction/<hash>
}

async function loadAgents() {
  // TODO: provider = new ethers.JsonRpcProvider(cfg.sepoliaRpc)
  //       for each name in cfg.ensNames: resolver = await provider.getResolver(name)
  //       show resolver.getAddress() + getText("com.swarmfund.role" | "url" | "com.swarmfund.hedera-evm" | "description")
}

async function refresh() {
  await Promise.allSettled([loadEconomics(), loadFeed(), loadAgents()]);
}
refresh();
setInterval(refresh, 10_000); // live updates during the demo
