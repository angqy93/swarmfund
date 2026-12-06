// Hedera Consensus Service audit trail. Every agent decision is submitted to an
// HCS topic *before* any trade is executed; if the audit write fails, the trade is blocked.
import { Client, PrivateKey, TopicMessageSubmitTransaction, TopicCreateTransaction } from "@hashgraph/sdk";
import { env, MIRROR_URL } from "./config.mjs";

let _client;
export function hederaClient() {
  if (_client) return _client;
  const id = env("HEDERA_OPERATOR_ID");
  // Use whichever env var actually holds a private key (raw hex or DER from portal.hedera.com).
  // An EVM *address* (40 hex chars) is not a key and is skipped.
  const candidates = [process.env.HEDERA_OPERATOR_KEY, process.env.HEDERA_OPERATOR_EVM_KEY]
    .map((k) => (k || "").trim().replace(/^0x/, ""))
    .filter((k) => /^[0-9a-fA-F]+$/.test(k) && k.length >= 64);
  if (!candidates.length) throw new Error("No valid Hedera private key: set HEDERA_OPERATOR_KEY (64 hex chars or DER)");
  const raw = candidates[0];
  const key = raw.length > 64
    ? PrivateKey.fromStringDer(raw)
    : process.env.HEDERA_OPERATOR_KEY_TYPE === "ED25519"
      ? PrivateKey.fromStringED25519(raw)
      : PrivateKey.fromStringECDSA(raw);
  _client = Client.forTestnet().setOperator(id, key);
  return _client;
}

export async function createTopic(memo = "SwarmFund agent decision log") {
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).execute(hederaClient());
  const receipt = await tx.getReceipt(hederaClient());
  return receipt.topicId.toString();
}

const MAX_HCS_BYTES = 1024;
const SIG_PLACEHOLDER = "0x" + "0".repeat(130); // an EIP-191 signature is always 65 bytes

/**
 * Fit an audit body into one HCS message: long free-text fields (reason, error) are shortened
 * instead of failing. LLM reasons with non-ASCII characters can otherwise push a decision over the limit.
 */
export function fitAuditBody(body, maxBytes = MAX_HCS_BYTES) {
  const size = (b) => Buffer.byteLength(JSON.stringify({ v: 1, body: b, signature: SIG_PLACEHOLDER }));
  const out = { ...body };
  for (const field of ["reason", "error"]) {
    if (size(out) <= maxBytes || typeof out[field] !== "string") continue;
    // Binary-search the longest prefix (in characters) that fits; measure in bytes (non-ASCII = 2-4 bytes).
    const full = [...out[field]];
    let lo = 0, hi = full.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (size({ ...out, [field]: full.slice(0, mid).join("") + "…" }) <= maxBytes) lo = mid; else hi = mid - 1;
    }
    if (lo > 0) out[field] = full.slice(0, lo).join("") + "…"; else delete out[field];
  }
  if (size(out) > maxBytes) throw new Error(`HCS message is ${size(out)} bytes even after shortening (max ${maxBytes})`);
  return out;
}

/**
 * Submit a JSON message signed by the acting agent's wallet.
 * Returns the HCS sequence number and consensus transaction id.
 */
export async function submitAudit(topicId, wallet, payload) {
  const body = fitAuditBody({ ...payload, agent: wallet.address, at: new Date().toISOString() });
  const signature = await wallet.signMessage(JSON.stringify(body));
  const message = JSON.stringify({ v: 1, body, signature });

  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(hederaClient());
  const receipt = await tx.getReceipt(hederaClient());
  return { sequence: receipt.topicSequenceNumber.toString(), txId: tx.transactionId.toString() };
}

export async function readAuditTrail(topicId, limit = 50) {
  const r = await fetch(`${MIRROR_URL}/api/v1/topics/${topicId}/messages?order=desc&limit=${limit}`);
  if (!r.ok) throw new Error(`mirror node ${r.status}`);
  const { messages } = await r.json();
  return messages.map((m) => ({
    sequence: m.sequence_number,
    consensusAt: m.consensus_timestamp,
    ...JSON.parse(Buffer.from(m.message, "base64").toString("utf8")),
  }));
}

/**
 * Submit a message someone else already signed (e.g. a website user publishing a report).
 * The server pays the HCS fee; the caller must have verified the signature first.
 */
export async function submitSigned(topicId, body, signature) {
  const message = JSON.stringify({ v: 1, body, signature });
  if (Buffer.byteLength(message) > MAX_HCS_BYTES) throw new Error(`HCS message too large (${Buffer.byteLength(message)} bytes)`);
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(hederaClient());
  const receipt = await tx.getReceipt(hederaClient());
  return { sequence: receipt.topicSequenceNumber.toString(), txId: tx.transactionId.toString() };
}
