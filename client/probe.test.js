import test from 'node:test';
import assert from 'node:assert/strict';
import hardhat from 'hardhat';
import {Wallet,getCreateAddress,toQuantity} from 'ethers';
import {creation,runtime} from './probe.js';
test('London probe with ordinary EIP-1559 sender, no PQ or QBFT claims',async()=>{
  const rpc=(method,...args)=>hardhat.network.provider.send(method,args);
  const w=Wallet.createRandom();
  await rpc('hardhat_setBalance',w.address,'0x1000000000000000000');
  const contract=getCreateAddress({from:w.address,nonce:0});
  for(const [nonce,to,data] of [[0,null,creation],[1,contract,'0x']]){
    const raw=await w.signTransaction({chainId:73991,nonce,to,data,maxPriorityFeePerGas:1,maxFeePerGas:2000000000,gasLimit:400000,type:2});
    const id=await rpc('eth_sendRawTransaction',raw);
    const r=await rpc('eth_getTransactionReceipt',id);
    assert.equal(r.status,'0x1');
    assert.equal(r.from,w.address.toLowerCase());
    await assert.rejects(rpc('eth_sendRawTransaction',raw),/nonce|known/i);
  }
  assert.equal(await rpc('eth_getCode',contract,'latest'),'0x'+runtime);
  for(const [slot,v] of [w.address,w.address,1].entries())
    assert.equal(BigInt(await rpc('eth_getStorageAt',contract,toQuantity(slot),'latest')),BigInt(v));
});
