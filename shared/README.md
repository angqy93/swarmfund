# shared/ — the contract between the three parts

Everything here is **generated** and **committed**, so Members B and C can work without running Hardhat.

| Path | Written by | Read by | What it is |
|---|---|---|---|
| `abi/*.json` | `npm run compile` (Member A) | agents, dashboard | Contract ABIs. Re-run compile after any contract change, then commit. |
| `deployments/hedera-testnet.json` | `npm run deploy` + `npm run setup:hcs` (Member A) | agents, dashboard | Live addresses on Hedera testnet + HCS topic id. |
| `deployments/hedera-testnet.example.json` | — | everyone | The exact shape the real file must have. |

**Rule:** only Member A edits this folder (via scripts). If you need a new field, ask A and update the example file first.
