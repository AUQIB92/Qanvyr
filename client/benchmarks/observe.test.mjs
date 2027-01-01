import test from 'node:test';
import assert from 'node:assert/strict';
import {observe} from './observe.mjs';
const call=(i,m,p)=>{
  if(m==='eth_blockNumber')return '0x2';
  if(m==='eth_getTransactionReceipt')return {transactionHash:p,blockHash:'b1',status:p==='a'?'0x1':'0x0'};
  const h=Number(p);
  return {number:p,timestamp:h*2,hash:'b'+h,parentHash:'b'+(h-1),stateRoot:'s',receiptsRoot:'r',
    transactionsRoot:'t',transactions:h===1?['a','b']:[]};
};
test('common window includes empty blocks and reports failed transfers separately',async()=>{
  const r=await observe(2,call);
  assert.equal(r.seconds,4);assert.equal(r.failed,1);assert.equal(r.successfulPerSecond,0.25);
});
test('measurement rejects disagreement on any node',async()=>{
  await assert.rejects(observe(2,(i,m,p)=>i===3&&p==='0x1'?{...call(i,m,p),stateRoot:'other'}:call(i,m,p)),/stateRoot mismatch/);
});
