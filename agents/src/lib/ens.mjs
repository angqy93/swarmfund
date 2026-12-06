// Live ENS discovery. Nothing here is hard-coded: every agent endpoint, payment
// contract and identity is resolved from ENS text records at runtime.
import { sepoliaProvider } from "./config.mjs";

export const ENS_KEYS = {
  role: "com.swarmfund.role",
  hederaEvm: "com.swarmfund.hedera-evm",
  marketplace: "com.swarmfund.marketplace",
  hcsTopic: "com.swarmfund.hcs-topic",
  chain: "com.swarmfund.chain",
  covers: "com.swarmfund.covers",
  url: "url",
  description: "description",
};

/** Resolve an agent's ENS profile. Throws if the name does not resolve. */
export async function resolveAgent(name, provider = sepoliaProvider()) {
  const resolver = await provider.getResolver(name);
  if (!resolver) throw new Error(`ENS name ${name} has no resolver (is it registered on Sepolia?)`);

  const [address, ...texts] = await Promise.all([
    resolver.getAddress(),
    ...Object.values(ENS_KEYS).map((k) => resolver.getText(k).catch(() => null)),
  ]);
  const profile = { name, address };
  Object.keys(ENS_KEYS).forEach((k, i) => (profile[k] = texts[i] || null));

  if (!profile.address) throw new Error(`ENS name ${name} has no address record`);
  return profile;
}

/** Discover a researcher and check the records a buyer needs before paying it. */
export async function discoverResearcher(name) {
  const p = await resolveAgent(name);
  const missing = ["url", "marketplace", "hederaEvm"].filter((k) => !p[k]);
  if (missing.length) throw new Error(`Researcher ${name} is missing ENS records: ${missing.join(", ")}`);
  if (p.role !== "researcher") throw new Error(`${name} is not registered as a researcher (role=${p.role})`);
  return p;
}
