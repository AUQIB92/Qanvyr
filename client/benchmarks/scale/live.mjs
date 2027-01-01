// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import {keccak256,toQuantity} from 'ethers';
import {signV3} from '../../v3/wire.js';
import {sharedToken} from '../token.mjs';
import {delta} from '../relay-metrics.mjs';

// Called exclusively from the fresh v4 lab with disposable, genesis-funded identities.
export async function liveScale({accounts,domain,call,wait,compare,atLeast,metrics,save,seconds,now=()=>performance.now()}){
  assert(Number.isInteger(seconds)&&seconds>=1&&seconds<=3600);
  const nodes=[0,1,2,3,4],recipient='0x'+'11'.repeat(20);
  const [owner,...holders]=accounts;
  assert([1,10,100].includes(holders.length));
  const token=sharedToken(owner.entry.address,recipient,holders.map(h=>h.entry.address));
  const nonces=new Map();
  const receipts=[];
  function sign(who,tx,gas){
    const nonce=nonces.get(who)??0;
    nonces.set(who,nonce+1);
    return signV3(who.key,domain,who.entry.address,1,{chainId:73991,nonce,tip:1,fee:2000000000,gas,...tx});
  }
  async function batch(raws){
    const pending=new Map(),heights=new Set();
    for(const raw of raws){
      const hash=await call(0,'eth_sendRawTransaction',raw);
      assert.equal(hash,keccak256(raw));
      pending.set(hash,true);
    }
    assert.equal(pending.size,raws.length);
    await wait(async()=>{
      for(const hash of pending.keys()){
        const receipt=await call(0,'eth_getTransactionReceipt',hash);
        if(!receipt)continue;
        assert.equal(receipt.transactionHash,hash);
        assert.equal(receipt.type,'0x72');
        assert.equal(receipt.status,'0x1');
        heights.add(Number(receipt.blockNumber));
        receipts.push({hash,block:Number(receipt.blockNumber),blockHash:receipt.blockHash,
          type:receipt.type,status:receipt.status,gasUsed:receipt.gasUsed});
        pending.delete(hash);
      }
      return !pending.size;
    });
    const tip=Math.max(...heights);
    await wait(()=>atLeast(nodes,tip));
    for(const h of heights)await compare(nodes,h);
    return tip;
  }
  // Activate holders before transferring. Bound the per-sender transaction pool backlog.
  await batch([sign(owner,token.setup[0],5000000)]);
  for(let i=1;i<token.setup.length;i+=32)
    await batch(token.setup.slice(i,i+32).map(tx=>sign(owner,tx,200000)));
  const results={setupCount:receipts.length,senders:holders.length,seconds,relay:process.env.PQ_RELAY??'off',phases:[]};
  for(const asset of ['native','token']){
    let count=0,tip;
    const samples=[],before=await metrics.snapshot();
    const resourcesBefore=metrics.resources?.();
    const start=now();
    do{
      const t=now();
      const raws=Array.from({length:100},(_,i)=>sign(holders[i%holders.length],
        asset==='token'?token.transfer:{to:recipient,value:1,data:'0x'},asset==='token'?200000:120000));
      tip=await batch(raws);
      samples.push(now()-t);
      count+=100;
    }while(now()-start<seconds*1000 && count+100<=Math.floor(1000000/holders.length)*holders.length);
    const elapsed=now()-start;
    const traffic=delta(before,await metrics.snapshot());
    for(const node of nodes){
      const tag=toQuantity(tip);
      const value=asset==='token'?await call(node,'eth_getStorageAt',token.address,token.balanceSlot,tag)
        :await call(node,'eth_getBalance',recipient,tag);
      assert.equal(BigInt(value),BigInt(count));
    }
    results.phases.push({asset,count,tip,elapsed,resourcesBefore,resourcesAfter:metrics.resources?.(),observedPerSecond:count*1000/elapsed,batchMs:samples,traffic});
    save('scale-progress.json',results);
    assert(elapsed>=seconds*1000,'Fixture supply exhausted before time target');
  }
  save('scale-live.json',results);
  if(metrics.resources)save('scale-receipts.json',receipts);
  return results;
}
