// SPDX-License-Identifier: Apache-2.0
import {resolve,delimiter} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {toolchain} from '../../v3/build.js';
import {generate} from './fixtures.mjs';
process.umask(0o077);
const chain=toolchain(true),profile=resolve(process.argv[2]);
const meta=JSON.parse(fs.readFileSync(profile+'/release.json'));
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
assert.equal(meta.profile,'core');
assert.equal(hash(profile+'/pq-besu.jar'),meta.overlay);
for(const [file,sum] of Object.entries(meta.distribution))assert.equal(hash(chain.dist+'/'+file),sum);
const root=fs.mkdtempSync(resolve('runs','scale-'));
console.log(root);
const inputs=process.argv[3]?resolve(process.argv[3]):root;
if(inputs===root)generate(root);
assert(fs.existsSync(inputs+'/ready'));
const seconds=Number(process.env.PQ_SOAK_SECONDS??60);
assert(Number.isInteger(seconds)&&seconds>=1&&seconds<=3600);
const cp=[root,profile+'/pq-besu.jar',chain.dist+'/lib/*'].join(delimiter);
execFileSync(chain.javac,['-proc:none','-cp',cp,'-d',root,'benchmarks/Execution.java','benchmarks/RelayProbe.java','benchmarks/scale/Matrix.java'],{stdio:'inherit'});
const java=(capacity,...args)=>execFileSync(chain.java,['--enable-native-access=ALL-UNNAMED','-Xms512m','-Xmx512m','-Dpq.scale=true','-cp',cp,...args],
  {env:{...process.env,PQ_TX_PROVIDER:'SUN',PQ_TX_KEY_CACHE:String(capacity),PQ_RELAY:'adaptive'},encoding:'utf8',maxBuffer:32*1024*1024});
const paths=['native-1','token-1','native-10','token-10','native-100','token-100'];
const file=x=>inputs+'/'+x;
const save=(name,data)=>fs.writeFileSync(root+'/'+name,data);
const relay=java(1,'org.hyperledger.besu.pq.RelayProbe','bench',...paths.map(x=>file(x)+'/pq.txt')).split('\n').filter(l=>l.startsWith('RELAY ')).map(l=>l.slice(6));
assert.equal(relay.length,24);
save('relay.csv',['case,batch,raw,stock,selected,wins,stockUs,selectedUs',...relay].join('\n')+'\n');
const results=[],roots={};
function parse(out){
  return Array.from(out.matchAll(/BENCH ([^\n]+)/g),m=>{
    const [rate,p50,p95,p99,bytes,gas,root]=m[1].trim().split(' ');
    assert.match(root,/^0x[0-9a-f]{64}$/);
    return {rate:+rate,p50:+p50,p95:+p95,p99:+p99,bytes:+bytes,gas:+gas,root};
  });
}
for(let round=0;round<4;round++){
  const cases=paths.slice(round*2%6).concat(paths.slice(0,round*2%6));
  if(round===3)cases.reverse();
  for(const capacity of round%2?[128,1]:[1,128]){
    const rows=parse(java(capacity,'Matrix',...cases.map(file)));
    assert.equal(rows.length,6);
    rows.forEach((r,i)=>{
      const key=cases[i];
      roots[key]??=r.root;
      assert.equal(roots[key],r.root);
      results.push({key,capacity,round,...r});
    });
    console.log('round',round,'cache',capacity,rows.map(r=>Math.round(r.rate)));
    save('execution.json',JSON.stringify(results,null,2));
  }
}
const output=java(128,'org.hyperledger.besu.ethereum.core.encoding.Execution',file('token-100'),'pq','1000',String(seconds));
const cycles=parse(output);
const [,n,time]=output.match(/SOAK (\d+) ([\d.]+)/);
assert.equal(cycles.length,+n);
assert(+time>=seconds && cycles.every(r=>r.root===roots['token-100']));
const info={overlay:meta.overlay,manifest:hash(profile+'/release.json'),arch:process.arch,node:process.version,provider:'SUN',capacity:128,seconds:+time,cycles:+n,measured:2000*n,executed:3000*n};
save('soak.json',JSON.stringify({info,cycles},null,2));
console.log(info);
