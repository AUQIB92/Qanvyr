import test from 'node:test';
import assert from 'node:assert/strict';
import {keccak256,toBeHex} from 'ethers';
import {liveRelay} from './live-relay.mjs';

function fixture(advance=false){
  let tip=20;
  const active=new Set([0,1,2,3,4]),receipts=new Map();
  return {
    start:id=>{active.add(id);tip+=2;},stop:id=>active.delete(id),
    makeTx:nonce=>toBeHex(nonce),save:()=>{},
    height:()=>tip,sleep:()=>{if(advance)tip++;},
    atLeast:(nodes,h)=>h<=tip&&nodes.every(id=>active.has(id)),
    wait:async fn=>assert(await fn()),
    compare:(nodes,h)=>assert(h<=tip&&nodes.every(id=>active.has(id))),
    call:(i,method,x)=>{
      if(method==='eth_sendRawTransaction'){
        const id=keccak256(x);
        assert(!receipts.has(id));
        receipts.set(id,{transactionHash:id,type:'0x72',status:'0x1',blockNumber:++tip});
        return id;
      }
      assert.equal(method,'eth_getTransactionReceipt');
      return receipts.get(x);
    }
  };
}
test('live relay orchestration follows the expected membership and workload',async()=>{
  const report=await liveRelay(fixture());
  assert.deepEqual(report.phases.map(p=>[p.nodes.length,p.count]),[[5,100],[4,32],[5,100]]);
});
test('live relay orchestration rejects progress during quorum loss',async()=>{
  await assert.rejects(liveRelay(fixture(true)),/Height changed without quorum/);
});
