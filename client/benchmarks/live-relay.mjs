// SPDX-License-Identifier: Apache-2.0
// Only called by lab.js on its newly created, disposable v4 network.
import {delta} from './relay-metrics.mjs';
import assert from 'node:assert/strict';
import {keccak256} from 'ethers';

export async function liveRelay({metrics,call,start,stop,height,wait,atLeast,compare,sleep,makeTx,save}){
  const all=[0,1,2,3,4],three=[0,1,2,4],two=[0,1,4];
  const report={relay:process.env.PQ_RELAY??'off',phases:[]};
  const sync=async(nodes,h)=>{
    await wait(()=>atLeast(nodes,h));
    await compare(nodes,h);
  };
  let nonce=4;
  async function load(name,nodes,count){
    const txs=Array.from({length:count},()=>makeTx(nonce++));
    const receipts=[],pending=new Map(),times=[],blocks=new Set();
    const before=await metrics?.snapshot();
    const resourcesBefore=metrics?.resources?.();
    const begin=performance.now();
    for(const raw of txs){
      const submitted=performance.now();
      const id=await call(0,'eth_sendRawTransaction',raw);
      assert.equal(id,keccak256(raw));
      assert(!pending.has(id));
      pending.set(id,submitted);
    }
    const submittedMs=performance.now()-begin;
    await wait(async()=>{
      for(const [id,t] of pending){
        const receipt=await call(0,'eth_getTransactionReceipt',id);
        if(!receipt)continue;
        assert.equal(receipt.status,'0x1');
        assert.equal(receipt.transactionHash,id);
        assert.equal(receipt.type,'0x72');
        receipts.push({hash:id,block:Number(receipt.blockNumber),blockHash:receipt.blockHash,
          type:receipt.type,status:receipt.status,gasUsed:receipt.gasUsed});
        blocks.add(Number(receipt.blockNumber));
        times.push(performance.now()-t);
        pending.delete(id);
      }
      return !pending.size;
    });
    const receiptsMs=performance.now()-begin;
    for(const h of blocks)await sync(nodes,h);
    times.sort((a,b)=>a-b);
    report.phases.push({name,nodes,count,receipts,submittedMs,receiptsMs,observedPerSecond:count*1000/receiptsMs,
      p50ObservedMs:times[Math.ceil(count*.50)-1],p99ObservedMs:times[Math.ceil(count*.99)-1],
      p95ObservedMs:times[Math.ceil(count*.95)-1],blocks:[...blocks],agreementMs:performance.now()-begin});
    if(metrics)report.phases.at(-1).traffic=delta(before,await metrics.snapshot());
    if(resourcesBefore)Object.assign(report.phases.at(-1),{resourcesBefore,resourcesAfter:metrics.resources()});
    save('relay-progress.json',report);
  }
  await load('healthy',all,100);
  await stop(3);
  await load('one validator offline',three,32);
  await stop(2);
  // Allow any block sealed before shutdown to arrive, then check a fixed common tip.
  await sleep(5000);
  const tip=await height(0);
  await sync(two,tip);
  for(let i=0;i<12;i++){
    await sleep(1000);
    for(const id of two)assert.equal(await height(id),tip,'Height changed without quorum');
  }
  report.stalledHeight=tip;
  await compare(two,tip);
  const beforeRecovery=await metrics?.snapshot();
  const restart=performance.now();
  start(2);
  await sync(three,tip+2);
  start(3);
  await sync(all,tip+3);
  for(const phase of report.phases)for(const h of phase.blocks)await compare(all,h);
  report.recoveryMs=performance.now()-restart;
  if(metrics)report.recoveryTraffic=delta(beforeRecovery,await metrics.snapshot());
  await load('recovered',all,100);
  save('relay-live.json',report);
  return report;
}
