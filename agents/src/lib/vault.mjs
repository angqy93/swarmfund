// Durable storage for the researcher server, kept on Hedera itself.
// Free hosts (Render) wipe the disk on every restart, which would lose every hosted report — and a buyer
// who already paid could no longer download it. So each stored record is gzipped, encrypted with
// AES-256-GCM (key derived from the server's secret, so the topic reveals nothing a buyer pays for),
// split into chunks that fit one HCS message, and written to the SwarmFund topic. On boot the server
// reads the topic back and rebuilds its store. The dashboard ignores these messages (no body.type).
import crypto from "node:crypto";
import zlib from "node:zlib";
import { TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { MIRROR_URL } from "./config.mjs";
import { hederaClient } from "./hcs.mjs";

const CHUNK = 700; // base64 chars per message, well under the 1024-byte HCS limit with the envelope
const MAX_PAGES = 80; // 8,000 topic messages

const keyFrom = (secret) => crypto.createHash("sha256").update(`swarmfund-vault:${secret}`).digest();

export function seal(secret, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const body = Buffer.concat([c.update(zlib.gzipSync(JSON.stringify(obj))), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

export function open(secret, b64) {
  const buf = Buffer.from(b64, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", keyFrom(secret), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(28)), d.final()])).toString("utf8"));
}

/** Envelope messages for one record. `ref` groups the chunks of one write. */
export function chunk(kind, id, sealed) {
  const ref = crypto.randomBytes(4).toString("hex");
  const parts = [];
  for (let i = 0; i < sealed.length; i += CHUNK) parts.push(sealed.slice(i, i + CHUNK));
  return parts.map((d, p) => JSON.stringify({ v: 1, vault: { k: kind, id: String(id), r: ref, p, n: parts.length, d } }));
}

/** Rebuild records from envelope messages (in topic order). Later complete writes of the same id win. */
export function assemble(secret, envelopes) {
  const groups = new Map();
  for (const e of envelopes) {
    const g = groups.get(e.r) ?? { k: e.k, id: e.id, n: e.n, parts: [], seq: 0 };
    g.parts[e.p] = e.d;
    g.seq = Math.max(g.seq, e.seq ?? 0);
    groups.set(e.r, g);
  }
  const out = {};
  for (const g of [...groups.values()].sort((a, b) => a.seq - b.seq)) {
    if (g.parts.filter(Boolean).length !== g.n) continue; // incomplete write
    let rec;
    try { rec = open(secret, g.parts.join("")); } catch { continue; } // not ours / tampered
    (out[g.k] ??= {})[g.id] = rec;
  }
  return out;
}

export function createVault({ topicId, secret, log = () => {} }) {
  let queue = Promise.resolve();
  return {
    /** Persist a record; writes are serialised and never throw into the caller. */
    save(kind, id, obj) {
      queue = queue.then(async () => {
        for (const message of chunk(kind, id, seal(secret, obj))) {
          const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(hederaClient());
          await tx.getReceipt(hederaClient());
        }
      }).catch((e) => log(`⚠ vault save ${kind}/${id} failed: ${e.message}`));
      return queue;
    },
    /** Read every vault record back from the mirror node: { kind: { id: obj } }. */
    async restore() {
      const envelopes = [];
      let url = `${MIRROR_URL}/api/v1/topics/${topicId}/messages?order=asc&limit=100`;
      for (let page = 0; url && page < MAX_PAGES; page++) {
        const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`mirror node ${r.status}`);
        const j = await r.json();
        for (const m of j.messages ?? []) {
          try {
            const parsed = JSON.parse(Buffer.from(m.message, "base64").toString("utf8"));
            if (parsed?.vault) envelopes.push({ ...parsed.vault, seq: Number(m.sequence_number) });
          } catch { /* not JSON */ }
        }
        url = j.links?.next ? `${MIRROR_URL}${j.links.next}` : null;
      }
      return assemble(secret, envelopes);
    },
  };
}
