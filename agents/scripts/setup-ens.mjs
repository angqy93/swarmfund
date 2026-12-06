// =============================================================================
// TODO (Member B · task B1) — Register agent identities on ENS (Sepolia)
// Run:  npm run setup:ens
// Prereq: you own ENS_PARENT_NAME on Sepolia (register at https://sepolia.app.ens.domains)
//         and SEPOLIA_PRIVATE_KEY is the owner wallet.
// =============================================================================
//
// WHAT THIS SCRIPT MUST DO
//  1. For each agent create a subname under ENS_PARENT_NAME:
//       researcher.<parent>   alpha.<parent>   beta.<parent>   gamma.<parent>
//     • Names registered in the ENS app are usually WRAPPED → use NameWrapper.setSubnodeRecord(
//         parentNode, label, owner, resolver, ttl=0, fuses=0, expiry=<parent expiry>)
//       If registry.owner(parentNode) is NOT the NameWrapper, use
//         ENSRegistry.setSubnodeRecord(parentNode, labelhash, owner, resolver, 0)
//     • Look up the current Sepolia addresses for ENSRegistry, NameWrapper and PublicResolver
//       in the official ENS docs (docs.ens.domains) and put them in .env — don't guess them.
//     • Check docs.ens.domains for anything ENSv2-specific the ENS prize expects.
//  2. On the PublicResolver set, for every agent:
//       addr(node)                       = the agent's EVM address (from .env.agents)
//       text "com.swarmfund.role"        = "researcher" | "trader"
//       text "com.swarmfund.hedera-evm"  = agent EVM address on Hedera
//       text "com.swarmfund.chain"       = "hedera-testnet:296"
//       text "com.swarmfund.hcs-topic"   = shared/deployments → hcsTopic
//       text "description"               = one line about the agent
//     and for the researcher additionally:
//       text "url"                       = RESEARCHER_PUBLIC_URL (public tunnel/host)
//       text "com.swarmfund.marketplace" = shared/deployments → marketplace
//       text "com.swarmfund.covers"      = "token-due-diligence"
//     Batch the record writes with resolver.multicall([...]) to save time.
//  3. Verify by resolving each name with agents/src/lib/ens.mjs → resolveAgent(name) and print it.
//  4. Append the names to dashboard/config.js → ensNames.
//
// The agents ALREADY read these exact keys (see agents/src/lib/ens.mjs → ENS_KEYS).
// =============================================================================

throw new Error("setup-ens.mjs is not implemented yet — see the TODO header (task B1 in TASKS.md)");
