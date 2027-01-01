// SPDX-License-Identifier: Apache-2.0
// Passive, bounded measurement of the prepared five-node lab. Never submits a transaction.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {rpc} from '../wire.js';

export async function observe(n,call){
  assert(Number.isInteger(n)&&n>0&&n<=10000);
  const all=(method,...args)=>Promise.all([0,1,2,3,4].map(i=>call(i,method,...args)));
  const heights=(await all('eth_blockNumber')).map(Number);
  const end=Math.min(...heights);
  assert(end>=n,'Insufficient common history');
  const block=async h=>{
    const blocks=await all('eth_getBlockByNumber','0x'+h.toString(16),false);
    const b=blocks[0];
    assert(b?.hash&&b.stateRoot&&b.receiptsRoot&&b.transactionsRoot);
    for(const x of blocks){
      assert.equal(Number(x.number),h);
      for(const field of ['hash','parentHash','stateRoot','transactionsRoot','receiptsRoot','timestamp','transactions'])
        assert.deepEqual(x[field],b[field],field+' mismatch at '+h);
    }
    return b;
  };
  let prior=await block(end-n);
  const start=Number(prior.timestamp);
  let included=0,success=0;
  for(let h=end-n+1;h<=end;h++){
    const b=await block(h);
    assert.equal(b.parentHash,prior.hash);
    assert(Number(b.timestamp)>Number(prior.timestamp));
    for(let offset=0;offset<b.transactions.length;offset+=8){
      const batch=b.transactions.slice(offset,offset+8);
      const receipts=await Promise.all(batch.map(hash=>call(4,'eth_getTransactionReceipt',hash)));
      for(const [i,r] of receipts.entries()){
        assert.equal(r?.transactionHash,batch[i]);assert.equal(r.blockHash,b.hash);
        assert(['0x0','0x1'].includes(r.status));included++;
        if(r.status==='0x1')success++;
      }
    }
    prior=b;
  }
  assert.equal((await block(end)).hash,prior.hash);
  const seconds=Number(prior.timestamp)-start;
  return {heights,first:end-n+1,last:end,hash:prior.hash,seconds,included,success,failed:included-success,
    includedPerSecond:included/seconds,successfulPerSecond:success/seconds};
}
if(process.argv[1]===resolve('benchmarks/observe.mjs')){
  const result=await observe(Number(process.argv[2]??100),(i,...args)=>rpc('http://127.0.0.1:'+(18600+i),...args));
  console.log(JSON.stringify(result,null,2));
}
