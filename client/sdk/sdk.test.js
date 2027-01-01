import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {keccak256,toBeHex} from 'ethers';
import {publicKey,deriveAddress,verifyV3} from '../v3/wire.js';
import {PQWallet,PQProvider,PQContract} from './index.js';
import {simulated} from './mock.mjs';
const domain=toBeHex(123,32),dest='0x'+'11'.repeat(20);
const abi=['function transfer(address,uint256) returns(bool)','function balanceOf(address) view returns(uint256)'];
function fixture(){
  const key=generateKeyPairSync('ml-dsa-65').privateKey;
  const pub=publicKey(key);
  const {state,provider}=simulated(domain,keccak256(pub),deriveAddress(pub));
  const wallet=new PQWallet(key,provider);
  return {state,provider,wallet,contract:new PQContract(dest,abi,wallet)};
}
test('encrypted wallet generation, registration, key rotation and reload',async t=>{
  const dir=await mkdtemp(tmpdir()+'/pqsdk-');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {provider,state}=simulated(domain);
  const pass='a disposable passphrase',file=dir+'/new.pem';
  const first=await PQWallet.create(file,pass,provider);
  state.account=first.address;
  assert.equal((await stat(file)).mode&0o777,0o600);
  await assert.rejects(PQWallet.create(file,pass,provider),/EEXIST/);
  await assert.rejects(PQWallet.load(file,'bad',{provider}));
  const wallet=await PQWallet.load(file,pass,{provider});
  await wallet.enroll();
  await assert.rejects(wallet.enroll(),/Already registered/);
  const next=await PQWallet.create(file+'2',pass,provider);
  await wallet.rotate(next);
  await assert.rejects(wallet.sendTransaction({to:dest}),/not active/);
  const rotated=await PQWallet.load(file+'2',pass,{provider,address:first.address});
  await rotated.sendTransaction({to:dest,value:5n});
  assert.deepEqual(state.raw.map(x=>verifyV3(x).op),[1,2,0]);
  assert.equal(verifyV3(state.raw[2]).version,2n);
});
test('concurrent requests serialize and ABI reads are decoded',async()=>{
  const {wallet,contract,state,provider}=fixture();
  assert.equal(await wallet.balance(),42n);
  assert.equal(await contract.balanceOf(dest),99n);
  await Promise.all([contract.transfer(dest,10n),contract.transfer(dest,11n)]);
  assert.deepEqual(state.raw.map(raw=>BigInt(verifyV3(raw).tx.nonce)),[0n,1n]);
  await assert.rejects(new PQContract(dest,abi,provider).transfer(dest,1),/signing wallet/);
  await assert.rejects(contract.write('balanceOf',[dest]),/state-changing/);
});
test('wrong chain, domain and key fail before submission',async()=>{
  const {contract,state}=fixture();
  state.chain='0x1';
  await assert.rejects(contract.transfer(dest,1),/Wrong/);
  state.chain='0x12107';
  state.domain=toBeHex(2,32);
  await assert.rejects(contract.transfer(dest,1),/Wrong/);
  state.domain=domain;
  state.commitment=domain;
  await assert.rejects(contract.transfer(dest,1),/not active/);
  assert.equal(state.raw.length,0);
});
test('pending, ambiguous and noncanonical submissions never auto-resend',async()=>{
  for(const flag of ['delay','badHash','missing']){
    const {contract,state,wallet}=fixture();
    state[flag]=true;
    await assert.rejects(contract.transfer(dest,1),e=>e.transactionHash===wallet.pendingHash);
    await assert.rejects(contract.transfer(dest,1),/Unresolved/);
    state[flag]=false;
    await wallet.resume();
    assert.equal(state.raw.length,1);
    assert.equal(wallet.pendingHash,null);
  }
});
test('reverted receipt consumes nonce and stale RPC state blocks a second send',async()=>{
  const {contract,state}=fixture();
  state.status='0x0';
  await assert.rejects(contract.transfer(dest,1),e=>e.receipt.status==='0x0');
  state.nonce=0n;
  await assert.rejects(contract.transfer(dest,2),/nonce behind/);
});
test('loopback restriction applies to transport',async()=>{
  await assert.rejects(new PQProvider({domain,url:'http://example.com'}).checkNetwork(),/ENDPOINT/);
});
test('contract writes reject an empty target and unknown fee overrides',async()=>{
  const {state,contract}=fixture();
  state.code='0x';
  await assert.rejects(contract.transfer(dest,1),/No deployed/);
  await assert.rejects(contract.transfer(dest,1,{gasLimit:99}),/Unsupported/);
  assert.equal(state.raw.length,0);
});
