require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

const SOLC_VERSION = "0.8.24";

// If the native compiler can't be downloaded (offline / restricted network),
// set USE_SOLCJS=1 to compile with the bundled solc-js package instead.
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (process.env.USE_SOLCJS === "1" && args.solcVersion === SOLC_VERSION) {
    const solc = require("solc");
    return {
      compilerPath: require.resolve("solc/soljson.js"),
      isSolcJs: true,
      version: args.solcVersion,
      longVersion: solc.version(),
    };
  }
  return runSuper();
});

const { normalizeEvmKey } = require("./scripts/lib/output.cjs");
// Accepts a raw hex key or the DER-encoded key from portal.hedera.com
const hederaKey = normalizeEvmKey(process.env.HEDERA_OPERATOR_EVM_KEY) || normalizeEvmKey(process.env.HEDERA_OPERATOR_KEY);
const sepoliaKey = normalizeEvmKey(process.env.SEPOLIA_PRIVATE_KEY);

module.exports = {
  paths: { sources: "./src", tests: "./test", artifacts: "./artifacts", cache: "./cache" },
  solidity: {
    version: SOLC_VERSION,
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" },
  },
  networks: {
    hederaTestnet: {
      url: process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
      chainId: 296,
      accounts: hederaKey ? [hederaKey] : [],
      timeout: 120000,
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
      chainId: 11155111,
      accounts: sepoliaKey ? [sepoliaKey] : [],
    },
  },
  mocha: { timeout: 120000 },
};
