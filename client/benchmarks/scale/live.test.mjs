import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {hexlify} from 'ethers';
import {bootstrap,verifyV3} from '../../v3/wire.js';
import {liveScale} from './live.mjs';

test('live scale driver signs ordered transfers and checks five RPC responses per workload',async()=>{
  const domain=hexlify(randomBytes(32));
  const accounts=Array.from({length:11},()=>{
    const key=generateKeyPairSync('ml-dsa-65').privateKey;
    return {key,entry:bootstrap(domain,key)};
  });
  const seen=new Map(),balances=[];
  let clock=0,h=0;
  const r=await liveScale({accounts,domain,seconds:1,now:()=>clock,save:()=>{},
    metrics:{snapshot:async()=>Array.from({length:5},()=>Array(7).fill(0))},
    wait:async fn=>assert(await fn()),atLeast:async()=>true,compare:async()=>{clock+=1200;},
    call:async(node,method,raw)=>{
      if(method==='eth_sendRawTransaction'){
        const {sender,tx,hash}=verifyV3(raw);
        assert.equal(Number(tx.nonce),seen.get(sender)??0);
        seen.set(sender,Number(tx.nonce)+1);
        return hash;
      }
      if(method==='eth_getTransactionReceipt'){
        return {type:'0x72',transactionHash:raw,status:'0x1',blockNumber:++h};
      }
      balances.push([node,method]);
      return '0x64';
    }});
  assert.deepEqual(r.phases.map(x=>x.count),[100,100]);
  assert.equal(seen.get(accounts[0].entry.address),22);
  for(const {entry} of accounts.slice(1))assert.equal(seen.get(entry.address),20);
  assert.deepEqual(balances,['eth_getBalance','eth_getStorageAt'].flatMap(m=>[0,1,2,3,4].map(i=>[i,m])));
});
