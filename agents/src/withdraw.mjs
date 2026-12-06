// Withdraw rebates / revenue from the marketplace.
//   node agents/withdraw.mjs --key TRADER_ALPHA_KEY
//   node agents/withdraw.mjs --key RESEARCHER_KEY
import { ethers } from "ethers";
import { hederaWallet, loadDeployment, loadAbi, tinybarToHbar, hashscanTx, log } from "./lib/config.mjs";

const i = process.argv.indexOf("--key");
const keyName = i > -1 ? process.argv[i + 1] : "TRADER_ALPHA_KEY";
const wallet = hederaWallet(keyName);
const m = new ethers.Contract(loadDeployment().marketplace, loadAbi("SwarmFundMarketplace"), wallet);

const bal = await m.balances(wallet.address);
if (bal === 0n) { log(keyName, "nothing to withdraw"); process.exit(0); }
const tx = await m.withdraw({ gasLimit: 200_000 });
await tx.wait();
log(keyName, `withdrew ${tinybarToHbar(bal)} HBAR — ${hashscanTx(tx.hash)}`);
