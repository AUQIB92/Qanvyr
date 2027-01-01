import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {decodeRlp,encodeRlp,keccak256} from 'ethers';
import {OP,REGISTRY,bootstrap,deriveAddress,genesisRegistry,publicKey,signV3,slots,verifyV3} from './wire.js';
const key=()=>crypto.generateKeyPairSync('ml-dsa-65').privateKey;
const a=key(),b=key(),network='0x'+'22'.repeat(32),sender=deriveAddress(publicKey(a));
const tx={chainId:73991,nonce:0,tip:1,fee:2000000000,gas:500000,to:'0x'+'11'.repeat(20),value:0,data:'0x'};
const raw=signV3(a,network,sender,1,tx);
const change=(wire,i,value)=>{const f=decodeRlp('0x'+wire.slice(4));f[i]=value;return '0x72'+encodeRlp(f).slice(2);};
test('v3 typed wire sign and verify, stable rotated sender',()=>{
  assert.equal(verifyV3(raw).sender,sender);assert.equal(verifyV3(raw).version,1n);
  const next=signV3(b,network,sender,2,{...tx,nonce:2});assert.equal(verifyV3(next).sender,sender);assert.equal(verifyV3(next).version,2n);
  assert.notEqual(deriveAddress(publicKey(b)),sender);
});
test('v3 binds every top-level field and rejects canonical violations',()=>{
  for(const [i,x] of [[0,'0x'+'33'.repeat(20)],[2,'0x'+'aa'.repeat(32)],[3,'0x02'],[4,'0x01'],[5,publicKey(b)],[6,publicKey(b)],[7,'0x'],[8,'0x00']])assert.throws(()=>verifyV3(change(raw,i,x)));
  assert.throws(()=>verifyV3(raw+'00'));assert.throws(()=>verifyV3('0x71'+raw.slice(4)));
  assert.throws(()=>verifyV3(change(raw,3,'0x0001')));
  for(const [i,x] of [[0,'0x01'],[1,'0x01'],[2,'0x02'],[3,'0x1234'],[4,'0x01'],[5,'0x'+'44'.repeat(20)],[6,'0x01'],[7,'0x01'],[8,['0x']]]){
    const f=decodeRlp('0x'+raw.slice(4)),b=decodeRlp(f[1]);b[i]=x;assert.throws(()=>verifyV3(change(raw,1,encodeRlp(b))));
  }
});
test('v3 native rotation and enrolment require correct shape and dual proofs',()=>{
  const op={...tx,to:REGISTRY};const r=signV3(a,network,sender,1,op,{op:OP.ROTATE,newKey:b});
  assert.equal(verifyV3(r).op,OP.ROTATE);const f=decodeRlp('0x'+r.slice(4));assert.throws(()=>verifyV3(change(r,8,f[7])));
  assert.throws(()=>signV3(a,network,sender,1,op,{op:OP.ROTATE,newKey:a}));
  assert.throws(()=>signV3(a,network,sender,1,op));
  assert.throws(()=>signV3(a,network,sender,0,{...op,nonce:1},{op:OP.ENROLL}));
  assert.throws(()=>signV3(a,network,sender,0,{...op,value:1},{op:OP.ENROLL}));
  assert.equal(verifyV3(signV3(a,network,sender,0,op,{op:OP.ENROLL})).op,OP.ENROLL);
});
test('v3 genesis commitment, domain, possession and reserved registry protection',()=>{
  const entry=bootstrap(network,a),alloc=genesisRegistry(network,[entry])[REGISTRY];
  assert.equal(alloc.code,'0x00');assert.equal(alloc.nonce,'0x1');assert.equal(alloc.storage[slots.network],network);
  assert.equal(alloc.storage[slots.commitment(sender)],keccak256(publicKey(a)));
  assert.equal(BigInt(alloc.storage[slots.version(sender)]),1n);assert.equal(BigInt(alloc.storage[slots.used(keccak256(publicKey(a)))]),1n);
  assert.throws(()=>genesisRegistry('0x'+'aa'.repeat(32),[entry]));assert.throws(()=>genesisRegistry(network,[entry,entry]));
});

test('v3 external signer encrypted keys and dual-passphrase rotation',async()=>{
  const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path'),cp=await import('node:child_process');
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'v3-cli-'));
  const p=crypto.randomBytes(32).toString('hex'),q=crypto.randomBytes(32).toString('hex');
  const cli=(input,...args)=>cp.execFileSync(process.execPath,['v3/cli.js',...args],{input,encoding:'utf8',stdio:'pipe'}).trim();
  try{
    const old=d+'/old.pem',next=d+'/new.pem',request=d+'/request.json',out=d+'/raw';
    const identity=JSON.parse(cli(p,'generate',old));cli(q,'generate',next);
    assert.equal(fs.statSync(old).mode&0o077,0);assert.match(fs.readFileSync(old,'utf8'),/ENCRYPTED PRIVATE KEY/);
    const entry=JSON.parse(cli(p,'bootstrap',old,network));assert.equal(entry.address,identity.address);
    fs.writeFileSync(request,JSON.stringify({sender:identity.address,version:'1',op:'rotate',tx:{...tx,to:REGISTRY}}));
    fs.writeFileSync(out,cli(JSON.stringify([p,q]),'rotate',old,next,network,request));
    const verified=JSON.parse(cli('','verify',out));assert.equal(verified.op,OP.ROTATE);assert.equal(verified.sender,identity.address);assert.equal(verified.stateVerified,false);
  }finally{fs.rmSync(d,{recursive:true});}
});

test('core wire rejects optional operations and oversize bodies',()=>{
  assert.deepEqual(Object.keys(OP),['SEND','ENROLL','ROTATE']);
  for(const op of [3,4,5])assert.throws(()=>signV3(a,network,sender,1,{...tx,to:REGISTRY},{op}),/V3_OP/);
  assert.throws(()=>verifyV3('0x72'+'00'.repeat(150000)),/V3_FORMAT/);
});
