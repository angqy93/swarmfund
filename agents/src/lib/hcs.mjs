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

/**
 * Submit a JSON message signed by the acting agent's wallet.
 * Returns the HCS sequence number and consensus transaction id.
 */
export async function submitAudit(topicId, wallet, payload) {
  const body = { ...payload, agent: wallet.address, at: new Date().toISOString() };
  const json = JSON.stringify(body);
  const signature = await wallet.signMessage(json);
  const message = JSON.stringify({ v: 1, body, signature });
  if (Buffer.byteLength(message) > 1024) throw new Error("HCS message exceeds 1024 bytes — shorten the payload");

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
