// SPDX-License-Identifier: Apache-2.0
import {encodeRlp} from 'ethers';
import {tracking,delta} from './relay-metrics.mjs';
import fs from 'node:fs';
import {resolve,delimiter} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {toolchain} from '../v3/build.js';
import {bootstrap} from '../v3/wire.js';

process.umask(0o077);
const chain=toolchain(!process.argv.includes('--source')),profile=resolve(process.argv[2]);
const root=fs.mkdtempSync(resolve('runs','core-check-'));
console.log(root);
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const meta=JSON.parse(fs.readFileSync(profile+'/release.json'));
assert.equal(meta.profile,'core');
assert.equal(hash(profile+'/pq-besu.jar'),meta.overlay);
const cp=[root,profile+'/pq-besu.jar',chain.dist+'/lib/*'].join(delimiter);
execFileSync(chain.javac,['-proc:none','-cp',cp,'-d',root,resolve('benchmarks/CoreProbe.java')],{stdio:'inherit'});
const network='0x'+randomBytes(32).toString('hex'),pub=root+'/network';
const run=(...args)=>execFileSync(process.execPath,args.map(String),{encoding:'utf8'});
const ids=[];
for(let i=0;i<5;i++){
  const path=root+'/member'+i;
  run('release/network.mjs','identity',network,i,'10.71.0.'+(i+1),root+'/keys'+i,path);
  ids.push(JSON.parse(fs.readFileSync(path)).id);
}
const account=bootstrap(network,generateKeyPairSync('ml-dsa-65').privateKey);
fs.writeFileSync(root+'/accounts',JSON.stringify([{...account,wei:'1000000000000000000'}]));
run('release/network.mjs','assemble',network,pub,root+'/accounts',...ids.map((_,i)=>root+'/member'+i));
const pins={PQ_GENESIS_SHA256:hash(pub+'/chain/genesis.json'),PQ_RELEASE_SHA256:hash(profile+'/release.json')};
const args=['--enable-native-access=ALL-UNNAMED','-cp',cp,'org.hyperledger.besu.pq.CoreProbe'];
const env=i=>({...process.env,...pins,PQ_HOME:pub+'/node'+i,PQ_CREDENTIALS:root+'/keys'+i});
for(let i=0;i<5;i++){
  execFileSync(process.execPath,['release/node.mjs','initialize',String(i),pub,root+'/keys'+i,profile,chain.dist],
    {env:env(i),stdio:'inherit'});
  const votes=()=>execFileSync(chain.java,[...args,'votes'],{env:env(i),encoding:'utf8'}).match(/VOTE 0x[0-9a-f]+|OBSERVER PASS/)?.[0];
  const first=votes();
  assert.match(first,i===4?/OBSERVER PASS/:/^VOTE 0x[0-9a-f]{64}$/);
  if(i!==4)assert.equal(votes(),first);
}
console.log('PASS four persistent signers, conflicting and stale vote refusal, observer refusal');
async function exchange(wrong,file,mode){
  const metrics=file?tracking(root,2):null;
  const bytes=[0,0];
  const peers=[0,4].map((id,i)=>spawn(chain.java,[...args,i?'server':'client',ids[i?0:wrong?1:4],...(file?[file]:[])],
    {env:{...env(id),...(file?{PQ_RELAY:mode,...metrics.start(i)}:{})},stdio:['pipe','pipe','inherit']}));
  const messages=new Set(),auth=new Set();
  let stop=false;
  try{
    await new Promise((done,fail)=>{
      const timer=setTimeout(()=>fail(Error('Peer exchange timeout')),file?60000:18000);timer.unref();
      const success=()=>{stop=true;clearTimeout(timer);done();};
      peers.forEach((p,i)=>{
        p.stdin.on('error',e=>{if(!stop)fail(e);});
        p.on('close',code=>{if(!stop)fail(Error('Probe exited '+code));});
        createInterface({input:p.stdout}).on('line',line=>{
          line=line.replace(/\x1b\[[0-9;]*m/g,'');
          if(process.env.TRACE_PROBE)console.log(i,line.startsWith('PROBE DATA')?'record '+line.length:line.slice(0,100));
          if(stop||!line.startsWith('PROBE '))return;
          if(line.startsWith('PROBE DATA ')){
            bytes[i]+=Buffer.byteLength(line.slice(11),'base64');
            peers[1-i].stdin.write(line.slice(11)+'\n');
          }
          if(line==='PROBE AUTH')auth.add(i);
          if(line==='PROBE MESSAGE')messages.add(i);
          if(line==='PROBE CLOSED'){
            if(wrong&&i===0&&!auth.has(0)&&!messages.has(0))success();
            else fail(Error('Unexpected close'));
          }
          if(!wrong&&auth.size===2&&messages.size===2)success();
        });
      });
    });
    if(metrics){
      const totals=await metrics.snapshot();
      const stats=delta(totals.map(r=>r.map(()=>0)),totals);
      assert.deepEqual(stats.nodes.map(n=>n.tlsBytes),bytes);
      assert.equal(stats.total.frames,40);
      return stats;
    }
  }finally{stop=true;for(const p of peers)p.stdin.end('STOP\n');}
}
await exchange(false);
await exchange(true);
console.log('PASS TLS 1.3 hybrid peer handshake, encrypted bidirectional delivery, wrong expected identity rejection');
const result={...pins,signers:4,observer:1,transport:'in-memory',passed:true};
if(process.argv.includes('--relay')){
  const files=process.argv.slice(process.argv.indexOf('--relay')+1);
  assert(files.length>=2);
  result.traffic=[];
  for(const folder of files){
    const rows=fs.readFileSync(resolve(folder,'pq.txt'),'utf8').trim().split(/\s+/).slice(1000,3000);
    assert.equal(rows.length,2000);
    const frame=root+'/probe.rlp';
    const chunks=[];
    for(let i=0;i<rows.length;i+=100){
      const raw=Buffer.from(encodeRlp(rows.slice(i,i+100)).slice(2),'hex');
      const size=Buffer.alloc(4);
      size.writeUInt32BE(raw.length);
      chunks.push(size,raw);
    }
    fs.writeFileSync(frame,Buffer.concat(chunks));
    const off=await exchange(false,frame,'off'),adaptive=await exchange(false,frame,'adaptive');
    assert.equal(off.total.stockBytes,adaptive.total.stockBytes);
    assert.equal(off.total.selectedBytes,off.total.stockBytes);
    assert(adaptive.total.selectedBytes<=off.total.selectedBytes);
    if(!result.traffic.length)assert(adaptive.total.tlsBytes<off.total.tlsBytes);
    result.traffic.push({fixture:folder,off,adaptive});
    console.log('PASS encrypted bytes',folder,off.total.tlsBytes,adaptive.total.tlsBytes);
  }
  fs.writeFileSync(root+'/encrypted.json',JSON.stringify(result.traffic,null,2));
  const {relay}=await import('./relay.mjs');
  await relay({chain,cp,root,env,files:files.slice(0,2)});
}
fs.writeFileSync(root+'/result.json',JSON.stringify(result,null,2));
