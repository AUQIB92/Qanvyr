// Run from client/. Offline sizing experiment only. Never accept untrusted frames here.
import {decodeRlp,encodeRlp,concat,toBeHex,keccak256} from 'ethers';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync,mkdtempSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {signV3,deriveAddress,publicKey,verifyV3} from '../../v3/wire.js';
const dir=mkdtempSync('runs/packing-'), cp=dir+':toolchain/besu/lib/*';
const bin=(process.env.JAVA_HOME||'toolchain/jdk25/Contents/Home')+'/bin/';
execFileSync(bin+'javac',['-proc:none','-cp',cp,'-d',dir,'benchmarks/alternatives/Size.java']);
function frame(encoded){
  const b=Buffer.from(encoded.slice(2),'hex'),size=Buffer.alloc(4);
  size.writeUInt32BE(b.length);return Buffer.concat([size,b]);
}
function pack(batch){
  const keys=[],cache=new Map(),dict=[],refs=[];
  for(const raw of batch){
    assert.equal(verifyV3(raw).op,0);
    const f=decodeRlp('0x'+raw.slice(4)),pub=f[5];
    let idx=keys.indexOf(pub);
    if(idx<0){idx=keys.push(pub)-1;cache.set(keccak256(pub),pub);}
    const record=id=>concat(['0x72',encodeRlp(f.with(5,id))]);
    dict.push(record(toBeHex(idx)));
    refs.push(record(keccak256(pub)));
  }
  const a=encodeRlp([keys,dict]),b=encodeRlp(refs);
  const [table,records]=decodeRlp(a);
  function check(rows,get){
    assert.deepEqual(rows.map(raw=>{
      const f=decodeRlp('0x'+raw.slice(4));
      return concat(['0x72',encodeRlp(f.with(5,get(f[5])))]);
    }),batch);
  }
  check(records,id=>table[Number(id)]);
  check(decodeRlp(b),id=>cache.get(id));
  return [encodeRlp(batch),a,b].map(frame);
}
function test(label,rows,size){
  assert.equal(rows.length%size,0);
  const n=rows.length/size,frames=[];
  for(let i=0;i<rows.length;i+=size)frames.push(...pack(rows.slice(i,i+size)));
  const sizes=JSON.parse(execFileSync(bin+'java',['--enable-native-access=ALL-UNNAMED','-cp',cp,'Size',String(n)],{input:Buffer.concat(frames)}));
  console.log([label,size,n,...sizes.flat()].join(','));
}
console.log('case,batch,count,base,snappy,dict,dictSnappy,warm,warmSnappy');
for(const folder of process.argv.slice(2)){
  const rows=readFileSync(folder+'/pq.txt','utf8').trim().split(/\s+/).slice(1000);
  assert.equal(rows.length,2000);
  test(folder,rows,100);
}
for(const k of [1,10,100]){
  const keys=Array.from({length:k},()=>generateKeyPairSync('ml-dsa-65').privateKey);
  const rows=Array.from({length:100},(_,i)=>{
    const key=keys[i%k];
    return signV3(key,'0x'+'22'.repeat(32),deriveAddress(publicKey(key)),1,{
      chainId:73991,nonce:Math.floor(i/k),tip:1,fee:2000000000,gas:120000,to:'0x'+'11'.repeat(20),value:1,data:'0x'});
  });
  for(const size of [1,10,100])test(k+'-senders',rows,size);
}
