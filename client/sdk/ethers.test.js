import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {Contract,ContractFactory,parseEther,keccak256,toBeHex} from 'ethers';
import {Wallet,JsonRpcProvider,eip1193} from './ethers.js';
import {deriveAddress,publicKey,verifyV3} from '../v3/wire.js';
import {simulated} from './mock.mjs';
const dest='0x'+'11'.repeat(20);
const domain=toBeHex(77,32);
const abi=['constructor(uint256 supply)','function transfer(address,uint256) returns (bool)','function balanceOf(address) view returns (uint256)'];

function fixture(t){
  const key=generateKeyPairSync('ml-dsa-65').privateKey;
  const pub=publicKey(key);
  const {state,provider:p}=simulated(domain,keccak256(pub),deriveAddress(pub));
  const provider=new JsonRpcProvider(p);
  t.after(()=>provider.destroy());
  return {wallet:new Wallet(key,provider),provider,state};
}
test('ethers random PQ wallet, encrypted JSON, connection and enrollment',async t=>{
  const fresh=Wallet.createRandom();
  const pass='disposable passphrase here';
  const json=await fresh.encrypt(pass);
  const {provider:p}=simulated(domain,undefined,fresh.address.toLowerCase());
  const provider=new JsonRpcProvider(p);
  t.after(()=>provider.destroy());
  const restored=(await Wallet.fromEncryptedJson(json,pass)).connect(provider);
  await assert.rejects(Wallet.fromEncryptedJson(json,'bad'));
  assert.equal(await restored.getAddress(),fresh.address);
  await restored.enroll();
  assert((await restored.pq.registration()).active);
});
test('unmodified ethers ContractFactory, Contract, read, write and wait',async t=>{
  const {wallet,state}=fixture(t);
  const factory=new ContractFactory(abi,'0x60006000',wallet);
  const c=await factory.deploy(100n);
  await c.waitForDeployment();
  const receipt=await c.deploymentTransaction().wait();
  assert.equal(receipt.status,1);
  assert.equal(receipt.contractAddress,await c.getAddress());
  const token=new Contract(await c.getAddress(),abi,wallet);
  assert.equal(await token.balanceOf(dest),99n);
  const sent=await token.transfer(dest,10n,{gasLimit:250000});
  assert.equal(sent.type,114);
  assert.equal(sent.signature,null);
  const confirmed=await sent.wait();
  assert.equal(confirmed.hash,sent.hash);
  assert.equal(confirmed.status,1);
  assert.equal(BigInt(verifyV3(state.raw[1]).tx.gas),250000n);
});
test('native value, explicit nonce, raw broadcast and lookup',async t=>{
  const {wallet,provider,state}=fixture(t);
  const tx=await wallet.populateTransaction({to:dest,value:parseEther('1')});
  const raw=await wallet.signTransaction(tx);
  assert.equal(state.raw.length,0);
  assert.equal(BigInt(verifyV3(raw).tx.value),10n**18n);
  const sent=await provider.broadcastTransaction(raw);
  assert.equal((await sent.wait()).hash,sent.hash);
  assert.equal((await provider.getTransaction(sent.hash)).from,wallet.address);
  await assert.rejects(wallet.sendTransaction(tx),/nonce/);
  const second=await wallet.sendTransaction({to:dest,value:2n});
  assert.equal(second.nonce,1);
  assert.equal(await provider.getBalance(dest),42n);
});
test('wrong chain, mismatched sender and unsupported fields do not send',async t=>{
  const {wallet,state}=fixture(t);
  for(const field of [{chainId:1},{from:dest},{accessList:[dest]},{type:3},{gasPrice:1,maxFeePerGas:2},{foo:'bar'}]){
    await assert.rejects(wallet.sendTransaction({to:dest,...field}));
  }
  assert.equal(state.raw.length,0);
});
test('EIP-1193 requests require explicit approval',async t=>{
  const {wallet,state}=fixture(t);
  const req={method:'eth_sendTransaction',params:[{from:wallet.address,to:dest,value:'0x2',gas:'0x20000'}]};
  await assert.rejects(eip1193(wallet).request(req),{code:4001});
  const provider=eip1193(wallet,{approve:tx=>tx.to===dest&&tx.value===2n&&Object.isFrozen(tx)});
  assert.deepEqual(await provider.request({method:'eth_accounts'}),[wallet.address]);
  assert.equal(await provider.request(req),keccak256(state.raw[0]));
  await assert.rejects(provider.request({method:'personal_sign'}),{code:4200});
});
test('EIP-1193 signer via BrowserProvider supports ethers contracts',async t=>{
  const {BrowserProvider}=await import('./ethers.js');
  const {wallet,state}=fixture(t);
  const browser=new BrowserProvider(eip1193(wallet,{approve:()=>true}),73991,{cacheTimeout:-1});
  t.after(()=>browser.destroy());
  const signer=await browser.getSigner();
  const c=new Contract(dest,abi,signer);
  const receipt=await (await c.transfer(dest,1n)).wait();
  assert.equal(receipt.status,1);
  assert.equal(BigInt(verifyV3(state.raw[0]).tx.gas),68000n);
});
test('Hardhat 2 artifact discovery, deploy and reconnect',async t=>{
  const {hardhatEthers}=await import('./hardhat.js');
  const {Artifacts}=await import('hardhat/internal/artifacts.js');
  const fs=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const dir=await fs.mkdtemp(tmpdir()+'/pq-artifacts-');
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const artifacts=new Artifacts(dir);
  await artifacts.saveArtifactAndDebugFile({_format:'hh-sol-artifact-1',sourceName:'contracts/Token.sol',
    contractName:'Token',abi,bytecode:'0x60006000',deployedBytecode:'0x00',linkReferences:{},deployedLinkReferences:{}});
  const {wallet}=fixture(t);
  const ethers=hardhatEthers({artifacts},wallet);
  assert.equal((await ethers.getSigners())[0],wallet);
  const contract=await ethers.deployContract('Token',[100n]);
  await contract.waitForDeployment();
  const reopened=await ethers.getContractAt('Token',await contract.getAddress());
  assert.equal((await (await reopened.transfer(dest,1)).wait()).status,1);
});
test('JSON key binding, signer message limits, and domain mismatch fail closed',async t=>{
  const {wallet,provider,state}=fixture(t);
  const payload=JSON.parse(await wallet.encrypt('a test passphrase only'));
  payload.keyAddress=dest;
  await assert.rejects(Wallet.fromEncryptedJson(JSON.stringify(payload),'a test passphrase only'),/mismatch/);
  await assert.rejects(wallet.signTypedData(),/not supported/);
  await assert.rejects(wallet.signMessage('hello'),/separate/);
  const raw=await wallet.signTransaction({to:dest,value:1n});
  state.domain=toBeHex(999,32);
  await assert.rejects(provider.broadcastTransaction(raw),/Wrong PQC/);
  assert.equal(state.raw.length,0);
});
test('prefetched blocks keep native transaction type and no ECDSA signature',async t=>{
  const {wallet,provider}=fixture(t);
  const sent=await wallet.sendTransaction({to:dest,value:4n});
  const {BrowserProvider}=await import('./browser.js');
  const browser=new BrowserProvider(eip1193(wallet));
  t.after(()=>browser.destroy());
  for(const p of [provider,browser]){
    const block=await p.getBlock(16,true);
    assert.equal(block.number,16);
    assert.equal(block.prefetchedTransactions[0].hash,sent.hash);
    assert.equal(block.prefetchedTransactions[0].signature,null);
    assert.equal(block.prefetchedTransactions[0].type,114);
    assert.equal(block.prefetchedTransactions[0].value,4n);
  }
});
test('ethers receives abi-encoded revert details',async t=>{
  const {provider,state}=fixture(t);
  const c=new Contract(dest,abi,provider);
  const data=c.interface.encodeErrorResult('Error',['restricted']);
  state.revert=Object.assign(new Error('execution reverted'),{rpcCode:3,data});
  await assert.rejects(c.balanceOf(dest),e=>e.code==='CALL_EXCEPTION'&&e.reason==='restricted');
});
test('concurrent enrollment checks sign once and reject an inactive key',async t=>{
  const {wallet,state}=fixture(t);
  state.version=0n;
  state.commitment=toBeHex(0,32);
  const [first,second]=await Promise.all([wallet.ensureEnrolled(),wallet.ensureEnrolled()]);
  assert.equal(first.status,'0x1');
  assert.equal(second,null);
  state.commitment=domain;
  await assert.rejects(wallet.ensureEnrolled(),/Already registered/);
  assert.equal(state.raw.length,1);
});
