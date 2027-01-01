import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {encodeRlp,decodeRlp,concat} from 'ethers';
import {account,sign,verify,rpc} from './wire.js';

const read=name=>fs.readFileSync('../pqc-besu-0.3/vectors/'+name,'utf8').trim();
const [,net,sender,der]=read('Registry.java').match(/NET="(.*?)".*?"0,(.*?),(.*?)"/);
const domain='0x'+net, binding={sender,spki:'0x'+der};
const tx=JSON.parse(fs.readFileSync('tx.json'));
const key=crypto.generateKeyPairSync('ml-dsa-65').privateKey;
const publicData=account(key);
const raw=sign(key,domain,tx);
test('Java BC public vector verified independently',()=>{
  assert.equal(verify(read('valid0'),domain,binding).hash,'0xd3b702e6999e1ca00ceef62fda1f58c40076107f28c54fdc29bc625e0f098932');
});
for(const kind of ['short','altered','bad']) test('Java rejection '+kind,()=>{
  assert.throws(()=>verify(read(kind+'0'),domain,binding));
});
test('creation, empty call and large nonce',()=>{
  const create=sign(key,domain,{...tx,nonce:'9007199254740993',to:null,data:'0x6000'});
  assert.equal(verify(create,domain,publicData).to,null);
  assert.equal(verify(create,domain,publicData).nonce,'9007199254740993');
  assert.equal(verify(raw,domain,publicData).to,tx.to);
});
test('wrong domain, sender or type',()=>{
  assert.throws(()=>verify(raw,'0x'+'00'.repeat(32),publicData),/PQ_SIGNATURE/);
  assert.throws(()=>verify(raw,domain,binding),/PQ_KEY/);
  assert.throws(()=>verify('0x02'+raw.slice(4),domain,publicData),/PQ_TYPE/);
});
test('trailing, oversized and noncanonical data',()=>{
  assert.throws(()=>verify(raw+'00',domain,publicData));
  assert.throws(()=>verify('0x71'+'00'.repeat(150000),domain,publicData),/PQ_SIZE/);
  for(const patch of [{nonce:-1},{nonce:2**54},{chainId:2},{keyVersion:1},{to:'0x'},{gas:'18446744073709551616'},{data:'0x'+'ff'.repeat(149999)}])
    assert.throws(()=>sign(key,domain,{...tx,...patch}));
});
for(const [i,field] of ['chain','nonce','tip','fee','gas','recipient','value','data','access list'].entries()){
  test('changed '+field,()=>{
    const [from,payload,sig]=decodeRlp('0x'+raw.slice(4));
    const fields=decodeRlp(payload);
    fields[i]=i===5?'0x'+'22'.repeat(20):i===8?['0x']:i===3?'0x1234':'0x02';
    const altered=concat(['0x71',encodeRlp([from,encodeRlp(fields),sig])]);
    assert.throws(()=>verify(altered,domain,publicData));
  });
}
test('signer CLI encrypted PEM round trip',()=>{
  const d=fs.mkdtempSync(os.tmpdir()+'/pqc-cli-');
  try{
    const input=crypto.randomBytes(32).toString('hex');
    const run=(...args)=>execFileSync(process.execPath,['cli.js',...args],{input,encoding:'utf8',stdio:'pipe'}).trim();
    const file=d+'/signer.pem';
    const pub=run('generate',file);
    assert.match(fs.readFileSync(file,'utf8'),/BEGIN ENCRYPTED PRIVATE KEY/);
    assert.equal(fs.statSync(file).mode&0o077,0);
    assert.throws(()=>run('generate',file));
    assert.equal(run('address',file),JSON.parse(pub).sender);
    fs.writeFileSync(d+'/pub',pub);
    fs.writeFileSync(d+'/raw',run('sign',file,domain,'tx.json'));
    assert.equal(JSON.parse(run('verify',d+'/raw',domain,d+'/pub')).sender,JSON.parse(pub).sender);
  }finally{fs.rmSync(d,{recursive:true});}
});
test('lab RPC is loopback only',async()=>{
  await assert.rejects(rpc('http://example.invalid','eth_chainId'),/PQ_ENDPOINT/);
});
