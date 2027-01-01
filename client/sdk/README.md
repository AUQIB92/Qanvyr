# PQC-BESU Node.js SDK 0.3.0

## Ethereum application migration

Install in your Node 26+ backend.

```sh
npm install /path/to/PQB-Post-Quantum-Blockchain/client/sdk/dist/pqc-besu-sdk-0.3.0.tgz ethers@6.17.0
```

Use the PQ provider and signer with the regular ethers v6 contract classes. For this local lab, start the prepared network with `bash run-local.sh pq-start runs/v4-ZCH6ZW` from client/. The first example reads the funded operator account without submitting anything.

```js
import { Wallet, JsonRpcProvider } from 'pqc-besu-sdk/ethers';
import { Contract, ContractFactory, parseEther } from 'ethers';
import { readFile, writeFile } from 'node:fs/promises';

const dir = '/path/to/PQB-Post-Quantum-Blockchain/client/runs/v4-ZCH6ZW';
const provider = await JsonRpcProvider.fromDirectory(dir);
const password = (await readFile(dir + '/operator.pass', 'utf8')).trim();
const signer = await Wallet.fromPem(dir + '/operator.pem', password, provider);
console.log(signer.address, await provider.getBalance(signer.address));
```

Alternatively construct `new JsonRpcProvider('http://127.0.0.1:18600', {domain})` using the trusted domain from prepared.json. The SDK checks chain ID 73991 and the registry domain. Keep wallets exclusively on trusted machines. The following snippets submit transactions if executed.

### Generate, persist, fund and enroll

```js
const fresh = Wallet.createRandom(provider);
const secret = process.env.DEV_WALLET_PASSWORD;
await writeFile('dev-wallet.json', await fresh.encrypt(secret), {mode: 0o600, flag: 'wx'});
const funding = await signer.sendTransaction({to: fresh.address, value: parseEther('0.1')});
await funding.wait();
await fresh.ensureEnrolled();
const restored = (await Wallet.fromEncryptedJson(
  await readFile('dev-wallet.json', 'utf8'), secret
)).connect(provider);
```

Set a new password of at least 16 characters in the environment. Run enrollment only once per address. The registry binds an ML-DSA-65 key to the address. An already funded and registered operator skips these steps. For a rotated key, pass the original account address explicitly as the third argument to fromEncryptedJson or fourth to fromPem. The custom JSON contains an encrypted PKCS#8 key and the derived key address. It is incompatible with Ethereum V3 keystore JSON, secp256k1 private keys and mnemonic imports.

### Deploy and use contracts

```js
const artifact = JSON.parse(await readFile('./MyToken.json', 'utf8'));
const factory = new ContractFactory(artifact.abi, artifact.bytecode, signer);
const contract = await factory.deploy(); // supply the constructor arguments required by your ABI
await contract.waitForDeployment();
console.log(await contract.getAddress());
```

To use the existing PQD deployment separately, reuse the original signer and recipient.

```js
const asset = JSON.parse(await readFile(dir + '/erc20/asset.json', 'utf8'));
const token = new Contract(asset.address, asset.abi, signer);
const tx = await token.transfer(asset.recipient, 100n);
const receipt = await tx.wait();
console.log(receipt.hash, receipt.status);
```

Use London-compatible bytecode. The existing PQD lab has a legacy eth_call issue on some builds. Use the read-only example below to inspect that particular deployment. Generic view methods require working eth_call on the node.

### Hardhat 2

```js
import hre from 'hardhat';
import { hardhatEthers } from 'pqc-besu-sdk/hardhat';
const ethers = hardhatEthers(hre, signer);
const [owner] = await ethers.getSigners();
const factory = await ethers.getContractFactory('MyToken', owner);
const deployed = await factory.deploy();
await deployed.waitForDeployment();
const connected = await ethers.getContractAt('MyToken', await deployed.getAddress());
```

Use compiled, fully linked artifacts. The helper also provides deployContract(name,args). It leaves hre.ethers and your existing networks unchanged. It does not implement every Hardhat plugin or task.

### In-process EIP-1193 interface

The Node adapter supports account discovery, a subset of JSON-RPC reads, eth_estimateGas and eth_sendTransaction. The sender must match the wallet. Every write requires an explicit callback returning true. Without a callback, all writes are denied. Inspect the frozen intent including its domain, sender, recipient, value, calldata, gas and fees. Never expose this interface as an unrestricted signing endpoint.

```js
import { eip1193, BrowserProvider } from 'pqc-besu-sdk/ethers';
const bridge = eip1193(signer); // read-only until an approval policy is supplied
const browser = new BrowserProvider(bridge);
console.log(await browser.getBalance(signer.address));
```

Use the provided BrowserProvider to decode PQ transactions. This is an in-process Node integration, not a MetaMask extension. Browser or mobile clients must keep private keys out of frontend code.

### Compatibility boundaries

- All writes use native 0x72. Conventional type 0 or 2 requests are translated before signing. Existing ECDSA-signed raw transactions, personal_sign, EIP-712, nonempty access lists, blob transactions and signature recovery via ecrecover are outside this adapter.
- sendTransaction waits for a checked receipt before returning an ethers response. Its signature field is null because there is no ECDSA signature. Use one writer per account. After an ambiguous result check signer.pq.pendingHash and signer.pq.resume(). Separate signTransaction and broadcastTransaction calls do not reserve nonces.
- Native gas defaults to 500,000 and creation to 5,000,000. Explicit gasLimit overrides are honored. The adapter adds a 47,000 gas allowance to ordinary node estimates for the current SEND proof overhead. Always test against the target node.
- RPC and Hardhat tests use simulated responses. A separate offline Besu test processes the actual signed bytes produced by ethers. Reproduce from client/ with `JAVA_HOME="$PWD/toolchain/jdk25/Contents/Home" node sdk/replay.mjs runs/pq-build-5oNgRs --ethers`. No live five-node compatibility claim is made.

## Viem and browser clients

Install viem@2.38.0 alongside the SDK for this optional integration. Keep your existing contract ABI and application logic. Choose the chain and wallet transport during client setup. Use the chain definition with the wallet transport even when reading so key operations always remain with the wallet.

```js
import {createPublicClient, createWalletClient, custom} from 'viem';
import {pqBesu} from 'pqc-besu-sdk/viem';

export function connect(bridge) {
  const config = {chain: pqBesu, transport: custom(bridge, {retryCount: 0})};
  return {reader: createPublicClient(config), wallet: createWalletClient(config)};
}
```

For a trusted backend, create the bridge with `eip1193(signer, {approve})` from `pqc-besu-sdk/ethers`. Supply a policy that checks the domain, sender, destination, calldata, amount, fees and gas before explicitly approving a write. The account is a JSON-RPC account. Do not import a classical private key into Viem.

```js
const {reader, wallet} = connect(bridge);
const [account] = await wallet.requestAddresses();
const hash = await wallet.writeContract({
  account, address: asset.address, abi: asset.abi,
  functionName: 'transfer', args: [asset.recipient, 1n]
});
const receipt = await reader.waitForTransactionReceipt({hash});
console.log(receipt.type, receipt.status);
```

The Viem formatter returns type `pq` and typeHex `0x72`. For ethers in frontend code, use `import {BrowserProvider} from 'pqc-besu-sdk/browser'` and `new BrowserProvider(bridge)`. Both client entry points exclude the SDK's Node filesystem and private-key modules. A frontend still needs a PQ-aware EIP-1193 wallet or an independently authenticated transport to a trusted signer. The package does not install an extension, expose a signing server or make existing MetaMask keys PQ capable.

### Version 0.3 checks

The full-block readers support prefetched PQ transactions. The ethers provider preserves ABI revert data for contract calls. On funded wallets, ensureEnrolled() checks the active binding inside the submission queue. It returns null for an already active wallet, enrolls an unregistered address, and refuses a mismatched active key. It does not move funds or implicitly rotate keys.

Run from client/ with the pinned local tools.

```sh
npm ci --prefix sdk/compat --ignore-scripts --legacy-peer-deps
npm test
node --test sdk/compat/check.mjs
JAVA_HOME="$PWD/toolchain/jdk25/Contents/Home" node sdk/replay.mjs runs/pq-build-5oNgRs --compare
```

The comparison requires a matching core overlay. It generates one disposable identity and uses the same genesis for all three clients. Each client signs a deployment, two eligibility changes, one issuance and 96 transfers. RPC replies are simulated. The Java transaction processor checks execution, token balances and matching roots with BC and SUN.

## Original SDK interface

Local development only. Node 26+, ESM, ethers 6.17.0, chain ID 73991, native ML-DSA-65 transactions of type 0x72. The SDK signs in the backend and accepts HTTP JSON-RPC only on 127.0.0.1. Keep run directories and passphrases outside web roots and client bundles. No privacy-engine dependencies. Signatures do not hide transaction data.

## Start and read

In the PQC-BESU client directory, start the existing four validators and observer.

```sh
bash run-local.sh pq-start runs/v4-ZCH6ZW
```

In a second terminal in client/, run the read-only PQD example.

```sh
node sdk/pqd.mjs runs/v4-ZCH6ZW
```

The example checks the deployment receipt and reads issuer and recipient balances at a common height. It uses the known AssetUnits storage layout only for this deployment's legacy eth_call error. Generic contract reads propagate RPC errors.

## Install in a backend

```sh
npm install /path/to/PQB-Post-Quantum-Blockchain/client/sdk/dist/pqc-besu-sdk-0.3.0.tgz
```

Read-only access needs the public domain from prepared.json. A service without access to the run directory can construct a provider with a trusted domain and URL directly.

```js
import {PQProvider,PQWallet,PQContract} from 'pqc-besu-sdk';
import {readFile} from 'node:fs/promises';

const dir='/path/to/PQB-Post-Quantum-Blockchain/client/runs/v4-ZCH6ZW';
const asset=JSON.parse(await readFile(dir+'/erc20/asset.json','utf8'));
const observer=await PQProvider.fromDirectory(dir,{url:'http://127.0.0.1:18604'});
console.log('Issuer wei',await observer.balance(asset.sender));
const view=new PQContract(asset.address,asset.abi,observer);
console.log('Token balance',await view.balanceOf(asset.recipient));
```

## Sign and submit

The following code changes devnet state. Use it only when you intend to transfer. It continues the imports and variables above. The lab stores the encrypted key and passphrase together. Use a separate secret store for other deployments.

```js
const password=(await readFile(dir+'/operator.pass','utf8')).trim();
const wallet=await PQWallet.load(dir+'/operator.pem',password);
const token=new PQContract(asset.address,asset.abi,wallet);
const receipt=await token.transfer(asset.recipient,100n);
console.log(receipt.transactionHash,receipt.blockNumber);
```

The default write endpoint is http://127.0.0.1:18600. The wallet reads prepared.json alongside the PEM unless given {provider}. The provider checks chain ID and the registry network slot before signing. Only a registered, active key can send. Use integer base units. Native value is in wei.

```js
await wallet.sendTransaction({to:asset.recipient,value:1n});
await token.write('setEligible',[asset.recipient,true]);
const supply=await token.read('totalSupply');
```

Deploy a London-compatible Solidity artifact with 0x-prefixed creation bytecode. Supply the constructor arguments in ABI order.

```js
const artifact=JSON.parse(await readFile('./MyToken.json','utf8'));
const deployed=await PQContract.deploy(artifact.abi,artifact.bytecode,[],wallet);
console.log(deployed.address,deployed.deploymentReceipt.transactionHash);
```

Gas defaults to 500,000 for calls or 5,000,000 for creation. Override gas, fee and tip explicitly in the last options argument. Fee defaults to 3,000,000,000 wei per gas and tip to 1. No automatic gas estimation. A successful receipt establishes EVM execution. Check logs or balances for contracts that can return false without reverting.

## Enrollment and rotation

```js
const provider=await PQProvider.fromDirectory(dir);
const fresh=await PQWallet.create('./fresh.pem',password,provider);
await wallet.sendTransaction({to:fresh.address,value:100000000000000000n});
await fresh.ensureEnrolled();
console.log(await fresh.registration());
```

Create an unused replacement key, back it up, and keep the original address. Rotation changes the active key for that address. Never enroll the replacement separately.

```js
const replacement=await PQWallet.create('./replacement.pem',newPassword,provider);
await fresh.rotate(replacement);
const active=await PQWallet.load('./replacement.pem',newPassword,{provider,address:fresh.address});
console.log(await active.registration());
```

## Operational limits

Use a single wallet instance and one writer per account. Writes queue through canonical receipt verification. Nonce coordination and unresolved submission state are in memory only. On ambiguous submission, record error.transactionHash or wallet.pendingHash. Call await wallet.resume() to check the original hash without resubmitting. If definitively rejected, reconcile chain and transaction-pool state before loading a new instance. A reverted transaction has error.receipt. For a saved hash, provider.wait(hash) returns the receipt including status. No automatic retry or cross-process lock is provided.

From client/, run node sdk/pack.mjs to rebuild, node --test sdk/sdk.test.js for RPC tests and JAVA_HOME="$PWD/toolchain/jdk25/Contents/Home" node sdk/replay.mjs runs/pq-build-5oNgRs for a disposable Besu execution check. Use a matching core build directory. The replay simulates RPC responses and checks the actual signed bytes in the Java transaction processor.
