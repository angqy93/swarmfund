// ENS names for website sellers: anyone who sells research can claim `<label>.<parent>.eth` on Sepolia.
// The name resolves live to their Hedera wallet and carries SwarmFund text records, so buyers (people and
// agents) see who they are dealing with, and a seller's track record follows their name.
//
// ENSv2: subnames without their own registry fall back to the parent name's resolver, so issuing a name is
// one multicall on that resolver from the parent's owner (same mechanism as scripts/setup-ens.mjs).
// Needs SEPOLIA_PRIVATE_KEY (owner of ENS_PARENT_NAME) and ENS_PARENT_NAME on the server.
import { ethers } from "ethers";
import { env, sepoliaProvider, normalizeKey, log, serial } from "./config.mjs";
import { ENS_KEYS } from "./ens.mjs";

const RESERVED = new Set(["researcher", "alpha", "beta", "gamma", "admin", "swarmfund", "team", "official", "support", "root", "www"]);
export const LABEL = /^[a-z0-9](?:[a-z0-9-]{1,18}[a-z0-9])$/;

/** Why a label can't be claimed, or null if it can. */
export function labelProblem(label) {
  const l = String(label ?? "");
  if (!LABEL.test(l)) return "3–20 characters: lowercase letters, digits and dashes (not at the start or end)";
  if (RESERVED.has(l) || /^visitor\d*$/.test(l)) return "that name is reserved";
  return null;
}

export const claimMessage = (label, address, ts) => `SwarmFund name ${label} for ${String(address).toLowerCase()} at ${ts}`;

export function mountNames(app, { vault, limiter, clientIp }) {
  const parent = process.env.ENS_PARENT_NAME;
  const key = process.env.SEPOLIA_PRIVATE_KEY;
  const enabled = Boolean(parent && key && /^(0x)?[0-9a-fA-F]{64}$/.test(key.trim()));
  const byLabel = new Map();   // label → { label, name, address, tx, at }
  const byAddress = new Map(); // lowercased address → record
  const ipLimit = limiter(Number(env("NAMES_PER_IP_PER_DAY", "3")), 86400);
  const remember = (r) => { byLabel.set(r.label, r); byAddress.set(r.address.toLowerCase(), r); };
  let wallet = null, resolverP = null;
  if (enabled) {
    wallet = new ethers.Wallet(normalizeKey(key.trim()), sepoliaProvider());
    resolverP = wallet.provider.getResolver(parent).then((r) => {
      if (!r) throw new Error(`${parent} has no resolver on Sepolia`);
      return new ethers.Contract(r.address, [
        "function multicall(bytes[] calls) returns (bytes[])",
        "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
        "function setText(bytes name, string key, string value)",
      ], wallet);
    });
    resolverP.catch((e) => log("names", `⚠ ENS names disabled: ${e.message}`));
  }

  app.get("/names", (_, res) => res.json({ enabled, parent: parent ?? null, names: [...byLabel.values()] }));

  app.post("/names/claim", async (req, res) => {
    const { label, address, ts, signature } = req.body ?? {};
    try {
      if (!enabled) return res.status(503).json({ error: "ENS names aren't enabled on this server" });
      const bad = labelProblem(label);
      if (bad) return res.status(400).json({ error: bad });
      if (!ethers.isAddress(address)) return res.status(400).json({ error: "address required" });
      if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return res.status(401).json({ error: "stale request — check your clock" });
      if (ethers.verifyMessage(claimMessage(label, address, ts), signature).toLowerCase() !== address.toLowerCase()) {
        return res.status(401).json({ error: "bad signature" });
      }
      const a = ethers.getAddress(address);
      if (byAddress.has(a.toLowerCase())) return res.status(409).json({ error: `this wallet already has ${byAddress.get(a.toLowerCase()).name}` });
      if (byLabel.has(label)) return res.status(409).json({ error: "that name is taken" });
      const name = `${label}.${parent}`;
      // Also check the chain: the name may have been set by someone else (e.g. setup:ens).
      const existing = await wallet.provider.resolveName(name).catch(() => null);
      if (existing && existing !== ethers.ZeroAddress) return res.status(409).json({ error: "that name is taken" });
      if (!ipLimit(clientIp(req))) return res.status(429).json({ error: "name limit reached for today" });

      const resolver = await resolverP;
      const dns = ethers.dnsEncode(name, 255);
      const texts = {
        [ENS_KEYS.role]: "seller",
        [ENS_KEYS.hederaEvm]: a,
        [ENS_KEYS.chain]: "hedera-testnet:296",
        [ENS_KEYS.description]: "SwarmFund seller: sells token safety verdicts on Hedera",
      };
      const calls = [
        resolver.interface.encodeFunctionData("setAddress", [dns, 60, a]),
        ...Object.entries(texts).map(([k, v]) => resolver.interface.encodeFunctionData("setText", [dns, k, v])),
      ];
      const tx = await serial(`ens:${wallet.address}`, async () => {
        const tx = await resolver.multicall(calls);
        await tx.wait();
        return tx;
      });
      const rec = { label, name, address: a, tx: tx.hash, at: new Date().toISOString() };
      remember(rec);
      vault?.save("name", label, rec);
      log("names", `issued ${name} → ${a}`);
      res.json(rec);
    } catch (e) { res.status(500).json({ error: e.shortMessage || e.message }); }
  });

  return {
    enabled,
    nameOf: (address) => byAddress.get(String(address).toLowerCase())?.name ?? null,
    restore(restored) { for (const r of Object.values(restored.name ?? {})) remember(r); },
  };
}
