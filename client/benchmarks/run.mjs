// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import {resolve,delimiter} from 'node:path';
import {execFileSync} from 'node:child_process';
import {Wallet,hexlify} from 'ethers';
import {bootstrap,genesisRegistry,signV3} from '../v3/wire.js';
import {toolchain} from '../v3/build.js';

process.umask(0o077);
const chain=toolchain(!process.argv.includes('--source'));
const profile=resolve(process.argv[2]);
const meta=JSON.parse(fs.readFileSync(profile+'/release.json'));
assert.equal(meta.profile,'core');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
assert.equal(hash(profile+'/pq-besu.jar'),meta.overlay);
for(const [file,sha] of Object.entries(meta.distribution))assert.equal(hash(chain.dist+'/'+file),sha);
const warm=1000,count=2000,repeats=4;
const dir=fs.mkdtempSync(resolve('runs','comparison-'));
console.log(dir);
const save=(file,data)=>fs.writeFileSync(dir+'/'+file,data,{flag:'wx'});
const network=hexlify(crypto.randomBytes(32)),key=crypto.generateKeyPairSync('ml-dsa-65').privateKey;
const entry=bootstrap(network,key),stock=Wallet.createRandom(),balance='0x1000000000000000000';
const alloc={...genesisRegistry(network,[entry]),[stock.address.toLowerCase()]:{balance},[entry.address]:{balance}};
save('genesis.json',JSON.stringify({config:{chainId:73991,berlinBlock:0,londonBlock:0},
  nonce:'0x0',timestamp:'0x0',gasLimit:'0x1c9c380',difficulty:'0x1',mixHash:'0x'+'00'.repeat(32),coinbase:'0x'+'00'.repeat(20),alloc}));
const raw={stock:[],pq:[]},recipient='0x'+'11'.repeat(20);
const erc20=process.argv.includes('--erc20')?await import('./token.mjs'):null;
const token=erc20?{stock:erc20.token(stock.address,recipient),pq:erc20.token(entry.address,recipient)}:null;
if(token)for(const [mode,t] of Object.entries(token))save(mode+'.token',t.address+' '+t.balanceSlot);
for(let nonce=0;nonce<warm+count;nonce++){
  const tx=mode=>({chainId:73991,nonce,...(token?token[mode].call(nonce):{to:recipient,value:1,data:'0x'})});
  const gas=token?(nonce===0?5000000:200000):120000;
  raw.stock.push(await stock.signTransaction({...tx('stock'),type:2,gasLimit:gas,maxPriorityFeePerGas:1,maxFeePerGas:2000000000}));
  raw.pq.push(signV3(key,network,entry.address,1,{...tx('pq'),gas,tip:1,fee:2000000000}));
}
for(const mode of Object.keys(raw))save(mode+'.txt',raw[mode].join('\n'));
const libs=chain.dist+'/lib/*';
execFileSync(chain.javac,['-proc:none','-cp',libs,'-d',dir,resolve('benchmarks/Execution.java')],{stdio:'inherit'});
const runs=[];
for(let fork=0;fork<repeats;fork++){
  for(const mode of fork%2?['pq','stock']:['stock','pq']){
    const cp=[dir,...(mode==='pq'?[profile+'/pq-besu.jar']:[]),libs].join(delimiter);
    const stdout=execFileSync(chain.java,['-Xms512m','-Xmx512m','--enable-native-access=ALL-UNNAMED','-cp',cp,
      'org.hyperledger.besu.ethereum.core.encoding.Execution',dir,mode,String(warm)],{encoding:'utf8'});
    const [rate,p50us,p95us,p99us,bytes,gas,root]=stdout.match(/BENCH (.+)/)[1].trim().split(' ');
    const result={fork,mode,rate:+rate,p50us:+p50us,p95us:+p95us,p99us:+p99us,bytes:+bytes,gas:+gas,root};
    runs.push(result);console.log(JSON.stringify(result));
  }
}
const median=v=>{v.sort((a,b)=>a-b);return (v[1]+v[2])/2;};
const summary={};
for(const mode of Object.keys(raw)){
  const rows=runs.filter(r=>r.mode===mode);
  assert.equal(new Set(rows.map(r=>r.root)).size,1);
  summary[mode]=Object.fromEntries(['rate','p50us','p95us','p99us','bytes','gas'].map(k=>[k,median(rows.map(r=>r[k]))]));
  summary[mode].gasCeilingPerSecond=Math.floor(30000000/summary[mode].gas)/2;
}
const classpath=[dir,profile+'/pq-besu.jar',libs].join(delimiter);
execFileSync(chain.javac,['-proc:none','-cp',classpath,'-d',dir,resolve('benchmarks/Signatures.java')],{stdio:'inherit'});
const sig=execFileSync(chain.java,['-Xms512m','-Xmx512m','-cp',classpath,'Signatures'],{encoding:'utf8'});
JSON.parse(sig);save('signatures.json',sig);
const evidence={workload:erc20?'AssetUnits transfer':'native transfer',codeHash:erc20?.codeHash,hardware:os.cpus()[0]?.model,platform:process.platform,arch:process.arch,node:process.version,
  java:execFileSync(chain.javac,['-version'],{encoding:'utf8'}).trim(),release:hash(profile+'/release.json'),
  overlay:meta.overlay,provenance:chain.provenance,warm,count,repeats,summary,runs};
save('results.json',JSON.stringify(evidence,null,2));
console.log(JSON.stringify(summary));
