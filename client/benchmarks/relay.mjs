// SPDX-License-Identifier: Apache-2.0
// Invoked only with the disposable identities created by qualify.mjs.
import fs from 'node:fs';
import {resolve} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {encodeRlp,keccak256} from 'ethers';

export async function relay({chain,cp,root,env,files}){
  assert.equal(files.length,2,'Supply native and token comparison directories');
  const paths=files.map(x=>resolve(x,'pq.txt'));
  execFileSync(chain.javac,['-proc:none','-cp',cp,'-d',root,resolve('benchmarks/RelayProbe.java')],{stdio:'inherit'});
  const args=['--enable-native-access=ALL-UNNAMED','-cp',cp,'org.hyperledger.besu.pq.RelayProbe'];
  const csv=['mode,fixture,batch,rawBytes,stockBytes,selectedBytes,wins,stockUs,selectedUs'];
  for(const mode of ['off','adaptive']){
    const rows=execFileSync(chain.java,[...args,'bench',...paths],{encoding:'utf8',env:{...process.env,PQ_RELAY:mode}});
    const lines=rows.split('\n').filter(x=>x.startsWith('RELAY '));
    assert.equal(lines.length,6);
    for(const line of lines)csv.push(mode+','+line.slice(6));
    if(mode==='adaptive')assert.ok(+lines[2].split(',')[5]>0,'Expected native batch compression');
  }
  fs.writeFileSync(root+'/relay.csv',csv.join('\n')+'\n');
  console.log(csv.join('\n'));
  const nodes=new Map(),report=[];
  async function start(id){
    const p=spawn(chain.java,[...args,'worker'],{env:{...env(id),PQ_RELAY:id===0?'adaptive':'off'},stdio:['pipe','pipe','inherit']});
    const it=createInterface({input:p.stdout})[Symbol.asyncIterator]();
    const exit=once(p,'exit');
    async function request(cmd){
      const timer=setTimeout(()=>p.kill('SIGKILL'),20000);
      try{
        if(cmd)p.stdin.write(cmd+'\n');
        for(;;){
          const {value,done}=await it.next();
          assert(!done,'relay worker exited '+id);
          const line=value.replace(/\x1b\[[0-9;]*m/g,'');
          if(line.startsWith('RELAY '))return line.slice(6);
        }
      }finally{clearTimeout(timer);}
    }
    nodes.set(id,{p,request,exit});
    assert.equal(await request(),'READY '+id);
  }
  async function crash(id){
    const {p,exit}=nodes.get(id);
    p.kill('SIGKILL');
    assert.equal((await exit)[1],'SIGKILL');
    nodes.delete(id);
  }
  const call=(id,cmd)=>nodes.get(id).request(cmd);
  const batches=paths.map(path=>fs.readFileSync(path,'utf8').trim().split(/\s+/));
  let last;
  async function phase(name,h,expected){
    const rows=batches[h%2].slice(h*100,h*100+100);
    const raw=Buffer.from(encodeRlp(rows).slice(2),'hex');
    const wire=await call(0,'PACK '+raw.toString('base64'));
    const load='LOAD '+h+' '+wire,hash=keccak256(raw);
    const ids=[...nodes.keys()];
    await Promise.all(ids.map(async i=>assert.equal(await call(i,load),hash)));
    const votes=await Promise.all(ids.filter(i=>i!==4).map(i=>call(i,'VOTE')));
    const count='COUNT '+[...votes,votes[0],...(last?[last]:[])].join(' ');
    await Promise.all(ids.map(async i=>assert.equal(await call(i,count),String(expected))));
    last=votes[0];
    report.push({name,h,processes:ids.length,uniqueSigners:expected,thresholdMet:expected>=3,bytes:Buffer.from(wire,'base64').length});
    console.log('PASS',name,expected,'distinct valid seals');
    return {load,hash,votes,count};
  }
  try{
    await Promise.all([0,1,2,3,4].map(start));
    const first=await phase('healthy',12,4);
    await crash(3);
    await phase('one validator down',13,3);
    await crash(2);
    await phase('two validators down',14,2);
    await start(3);
    assert.equal(await call(3,first.load),first.hash);
    assert.equal(await call(3,'VOTE'),first.votes[3],'persisted vote mismatch');
    await phase('one restored',15,3);
    await start(2);
    await phase('all restored',16,4);
    fs.writeFileSync(root+'/relay.json',JSON.stringify({transport:'process pipes',liveBesu:false,report},null,2));
  }finally{
    for(const {p} of nodes.values())p.kill('SIGKILL');
    await Promise.allSettled([...nodes.values()].map(n=>n.exit));
  }
}
