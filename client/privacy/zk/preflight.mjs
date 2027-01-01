// SPDX-License-Identifier: Apache-2.0
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {check,pinned} from './integrity.mjs';
import {proveLocal} from './prover.mjs';

const hash=(...parts)=>{
  const h=createHash('sha256');
  for(const p of parts)h.update(p);
  return h.digest();
};
const n=x=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(x));return b;};
const byte=i=>Buffer.from([i]);

// Public deterministic test ledger. Never use these values for a live allocation.
export function vector(){
  const domain=hash('PQZ1/test network'),channel=hash('PQZ1/test channel');
  const d=Buffer.concat([domain,channel]);
  const secret=hash('PQZ1/test owner'),seed=hash('PQZ1/test seed');
  const owners=Array.from({length:16},(_,i)=>hash('PQZ1/owner',d,i?hash(byte(i)):secret));
  const salts=owners.map((_,i)=>hash('salt',byte(i)));
  const balances=[50,...Array(15).fill(0)];
  const row=i=>Buffer.concat([owners[i],n(balances[i]),salts[i]]);
  const leaves=()=>Buffer.concat(owners.map((_,i)=>hash('PQZ1/leaf',d,byte(i),row(i))));
  const args=Buffer.concat([d,n(1),Buffer.from([0,1,0,0]),n(7)]);
  const input=Buffer.concat([args,secret,seed,leaves(),row(0),row(1)]);
  const old=hash('PQZ1/state',d,n(0),leaves());
  const record=hash('PQZ1/receipt',args,seed,old);
  balances[0]-=7;balances[1]+=7;
  for(const i of [0,1])salts[i]=hash('PQZ1/salt',seed,record,byte(i));
  const next=hash('PQZ1/state',d,n(1),leaves());
  return {input,journal:Buffer.concat([d,old,next,record,n(1)])};
}

export function preflight(path,expected,fixture){
  pinned(path,expected);
  check(fixture.length>200&&fixture.length<=1048640&&fixture.subarray(32,200).equals(vector().journal));
  const run=(input,want)=>{
    const child=spawnSync(path,['verify'],{env:{},input,maxBuffer:4096,timeout:30000});
    check(child.status===0&&child.stdout.equals(Buffer.from(want)));
  };
  run(fixture,'V');
  for(const offset of [0,32,64,96,128,160,199]){
    const bad=Buffer.from(fixture);bad[offset]^=1;run(bad,'I');
  }
  run(fixture.subarray(0,200),'I');
  run(fixture.subarray(0,-1),'I');
  run(Buffer.concat([fixture,byte(0)]),'I');
  return '0x'+fixture.subarray(0,32).toString('hex');
}

if(process.argv[1]===resolve('privacy/zk/preflight.mjs')&&process.argv[2]==='generate'){
  const fixture=proveLocal(vector().input,process.env.PQ_ZK_IMAGE);
  const image=preflight(process.env.PQ_ZK_VERIFIER,process.env.PQ_ZK_SHA256,fixture);
  writeFileSync(process.argv[3],fixture,{flag:'wx',mode:0o600});
  console.log(JSON.stringify({image,sha256:hash(fixture).toString('hex')}));
}
