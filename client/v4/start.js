// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {preflight} from '../loopback.js';
import {rpc} from '../wire.js';

process.umask(0o077);
if(process.env.PQ_PROFILE && process.env.PQ_PROFILE!=="lab-hybrid")
  throw Error("Strict transport unavailable: this launcher uses hybrid TLS and classical RLPx");
const dir=resolve(process.argv[2]);
const read=name=>JSON.parse(fs.readFileSync(dir+'/'+name,'utf8'));
const provider=process.env.PQ_TX_PROVIDER??'BC';
assert(['BC','SUN'].includes(provider),'PQ_TX_PROVIDER must be BC or SUN');
const prepared=read('prepared.json');
if(provider==='SUN'){
  assert(fs.existsSync(dir+'/work/classes/org/hyperledger/besu/ethereum/core/encoding/TransactionVerifier.class'),
    'This prepared network predates provider selection. Use a fresh pq-init test network for SUN.');
}
console.log('Transaction verification provider',provider);
assert.equal(dir,prepared.dir,'The generated node paths require the original network directory');
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(dir+'/chain/genesis.json')).digest('hex'),prepared.genesis,'Genesis changed');
const args=Array.from({length:5},(_,i)=>read('args'+i+'.json'));
await preflight();
const children=new Set();
let stopping=false;
function stop(code){
  if(stopping)return;
  stopping=true;
  process.exitCode=code;
  for(const child of children)child.kill('SIGTERM');
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop(0));
try{
  for(const [i,options] of args.entries()){
    const data=dir+'/node'+i;
    const fd=fs.openSync(data+'/process.log','a');
    try{
      const child=spawn(dir+'/bin/besu',options,{stdio:['ignore',fd,fd],
        env:{...process.env,PQ_HOME:data,BESU_OPTS:'-Xmx512m -XX:ActiveProcessorCount=2'}});
      children.add(child);
      child.on('error',e=>{console.error(e.message);stop(1);});
      child.once('close',code=>{
        children.delete(child);
        if(!stopping){console.error('Unexpected exit',i,code,data+'/process.log');stop(1);}
      });
    }finally{fs.closeSync(fd);}
  }
}catch(e){stop(1);throw e;}
console.log('Starting four validators and one observer. Ctrl+C stops this network.');
const call=(i,m,...p)=>rpc('http://127.0.0.1:'+(18600+i),m,...p);
let busy=false,previous=-1;
setInterval(async()=>{
  if(stopping||busy)return;
  busy=true;
  try{
    const heads=await Promise.all(args.map((_,i)=>call(i,'eth_blockNumber').then(Number)));
    const height=Math.min(...heads);
    const blocks=await Promise.all(args.map((_,i)=>call(i,'eth_getBlockByNumber','0x'+height.toString(16),false)));
    if(blocks.some(b=>!b?.hash||!b.stateRoot))throw Error('Waiting for synchronized headers');
    if(new Set(blocks.map(b=>b.hash+'/'+b.stateRoot)).size!==1){
      console.error('Block or state root disagreement at',height);stop(1);return;
    }
    console.log(new Date().toISOString(),heads,height===previous?'unchanged':'common height',height,blocks[0].hash);
    previous=height;
  }catch(e){if(!stopping)console.error('Waiting for RPC',e.message);}
  finally{busy=false;}
},5000).unref();
