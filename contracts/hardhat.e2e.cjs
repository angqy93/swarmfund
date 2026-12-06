const base = require("./hardhat.config.cjs");
module.exports = { ...base, networks: { ...base.networks, hardhat: { chainId: 296 } } };
