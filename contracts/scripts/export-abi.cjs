// Copies contract ABIs from Hardhat artifacts into shared/abi/ so the agents and the
// dashboard can use them without installing or running Hardhat.
// Runs automatically as part of `npm run compile`.
const fs = require("fs");
const path = require("path");

const ART = path.join(__dirname, "..", "artifacts", "src");
const OUT = path.join(__dirname, "..", "..", "shared", "abi");
const CONTRACTS = {
  SwarmFundMarketplace: "SwarmFundMarketplace.sol",
  TestToken: "demo/TestToken.sol",
  MiniAMM: "demo/MiniAMM.sol",
};

fs.mkdirSync(OUT, { recursive: true });
for (const [name, file] of Object.entries(CONTRACTS)) {
  const artifact = JSON.parse(fs.readFileSync(path.join(ART, file, `${name}.json`), "utf8"));
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(artifact.abi, null, 2) + "\n");
  console.log(`exported shared/abi/${name}.json`);
}
