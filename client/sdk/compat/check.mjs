// Run with node --test sdk/compat/check.mjs after npm ci in sdk/compat.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createPublicClient,createWalletClient,custom,parseAbi} from 'viem';
import {keccak256,toBeHex} from 'ethers';
import {simulated} from '../mock.mjs';
import {Wallet,JsonRpcProvider,eip1193} from '../ethers.js';
import {publicKey,deriveAddress,verifyV3} from '../../v3/wire.js';
import {pqBesu} from './viem.js';

const address='0x'+'11'.repeat(20);
function setup(t,approve){
  const key=generateKeyPairSync('ml-dsa-65').privateKey;
  const pub=publicKey(key);
  const {provider,state}=simulated(toBeHex(9,32),keccak256(pub),deriveAddress(pub));
  const backend=new JsonRpcProvider(provider);
  t.after(()=>backend.destroy());
  const signer=new Wallet(key,backend);
  const config={chain:pqBesu,transport:custom(eip1193(signer,{approve}),{retryCount:0})};
  return {wallet:createWalletClient({...config,account:signer.address}),
    reader:createPublicClient(config),state};
}
test('Viem native sends, gas, full blocks, reads and simulation',async t=>{
  const {reader,wallet,state}=setup(t,intent=>intent.to===address);
  assert.equal(await reader.getChainId(),73991);
  assert.equal(await reader.estimateGas({account:wallet.account,to:address,value:1n}),68000n);
  const hash=await wallet.sendTransaction({to:address,value:3n});
  const tx=await reader.getTransaction({hash});
  assert.equal(tx.value,3n);
  assert.equal(tx.type,'pq');
  const block=await reader.getBlock({blockNumber:16n,includeTransactions:true});
  assert.equal(block.transactions[0].type,'pq');
  assert.equal(block.transactions[0].hash,hash);
  const abi=parseAbi(['function balanceOf(address) view returns (uint256)','function set(uint256)']);
  assert.equal(await reader.readContract({address,abi,functionName:'balanceOf',args:[address]}),99n);
  const {request}=await reader.simulateContract({account:wallet.account,address,abi,functionName:'set',args:[15n]});
  await wallet.writeContract(request);
  assert.equal(state.raw.length,2);
  for(const raw of state.raw)assert.equal(verifyV3(raw).op,0);
});
test('Viem explicit denial prevents submission',async t=>{
  const {wallet,state}=setup(t,()=>false);
  await assert.rejects(wallet.sendTransaction({to:address,value:3n}));
  assert.equal(state.raw.length,0);
});
