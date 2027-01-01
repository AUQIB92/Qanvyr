// SPDX-License-Identifier: Apache-2.0
// RWA application using the client's generic private channel.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {getBytes,hexlify,isHexString,keccak256} from 'ethers';
import {publicKey,REGISTRY,verifyV3,OP} from '../privacy/wire.mjs';
import {bytes,hash,random,pub,seal,open,validate,header,approve,combine,slot} from '../privacy/channel.mjs';
import {rpc} from '../wire.js';
process.umask(0o077);
const [cmd,...a]=process.argv.slice(2);
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const save=(f,v)=>fs.writeFileSync(f,bytes(v),{flag:'wx',mode:0o600});
const load=(file,password)=>crypto.createPrivateKey({key:fs.readFileSync(file),passphrase:password});
const stdin=()=>fs.readFileSync(0,'utf8').trim();
const encKey=()=>load(a[1],stdin());
const amount=x=>{assert(typeof x==='string'&&/^(0|[1-9][0-9]{0,76})$/.test(x));return BigInt(x);};
function checkState(c,s){
  assert(s.network===c.network&&s.channel===c.id&&isHexString(s.salt,32));
  assert(amount(s.seq)<(1n<<64n)&&amount(s.supply)>0n);
  let sum=0n;
  for(const [id,h] of Object.entries(s.holders)){
    assert(id===keccak256(h.sign)&&pub(h.sign).asymmetricKeyType==='ml-dsa-65');
    assert(pub(h.view).asymmetricKeyType==='ml-kem-768'&&typeof h.eligible==='boolean');
    sum+=amount(h.balance);
  }
  assert.equal(sum,amount(s.supply));
  assert(s.operators.length===2&&s.operators[0]!==s.operators[1]);
  for(const k of s.operators)assert(pub(k).asymmetricKeyType==='ml-kem-768');
  if(s.seq==='0')assert.equal(hash(s),c.root);
}
function encryptFor(c,kind,value,keys){
  return [...new Set(keys)].map(k=>seal(c,kind,value,k));
}
function decrypt(c,kind,list,key){
  const box=list.find(b=>b.meta[4]===keccak256(publicKey(key)));
  assert(box,'No disclosure for this key');
  return open(c,kind,box,key);
}
function verifyIntent(c,r){
  const t=r.intent;
  assert.deepEqual(Object.keys(t),['network','channel','previous','seq','from','to','units','salt']);
  assert(isHexString(t.previous,32)&&t.network===c.network&&t.channel===c.id&&isHexString(t.salt,32)&&isHexString(t.to,32));
  assert(t.from===keccak256(r.sign)&&t.from!==t.to&&amount(t.units)>0n&&amount(t.seq)>0n);
  const key=pub(r.sign);
  assert(key.asymmetricKeyType==='ml-dsa-65'&&crypto.verify(null,bytes(['PQC-BESU/Units/1',t]),key,getBytes(r.signature)));
}
function advance(c,s,r){
  checkState(c,s);verifyIntent(c,r);
  const t=r.intent,n=structuredClone(s),f=n.holders[t.from],to=n.holders[t.to];
  assert(f?.eligible&&to?.eligible&&f.sign===r.sign);
  assert(t.previous===hash(s)&&amount(t.seq)===amount(s.seq)+1n&&amount(f.balance)>=amount(t.units));
  f.balance=String(amount(f.balance)-amount(t.units));
  to.balance=String(amount(to.balance)+amount(t.units));
  n.seq=t.seq;n.salt=hash(['PQC-BESU/Units/salt',s.salt,t.salt]);
  checkState(c,n);
  return {next:n,transition:header(c,hash(s),hash(n),hash(r),n.seq)};
}
if(cmd==='key'){
  const password=stdin();assert(password.length>=16);
  const pair=crypto.generateKeyPairSync('ml-kem-768');
  fs.writeFileSync(a[0],pair.privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:password}),{flag:'wx',mode:0o600});
  console.log(publicKey(pair.publicKey));
}else if(cmd==='init'){
  const input=read(a[0]),id=random(),network=input.network;
  assert(input.operators.length===2 && new Set([...input.operators,...input.holders.map(h=>h.view)]).size===input.holders.length+2);
  const holders={};
  for(const {sign,view,balance,eligible} of input.holders){
    const k=keccak256(sign);assert(!holders[k]&&!input.keys.includes(sign));
    assert(!input.operators.includes(view));
    holders[k]={sign,view,balance,eligible};
  }
  const s={network,channel:id,seq:'0',salt:random(),supply:input.supply,operators:input.operators,holders};
  const c=validate({network,id,keys:input.keys,root:hash(s)});
  checkState(c,s);
  save(a[1],encryptFor(c,'state',s,s.operators));
  save(a[2],[c]);
}else{
  const c=validate(read(a[0])[0]);
  if(cmd==='instruct'){
    const key=encKey(),sign=publicKey(key),req=read(a[2]);
    assert(req.operators.length===2&&req.operators[0]!==req.operators[1]);
    const intent={network:c.network,channel:c.id,previous:req.previous,seq:req.seq,from:keccak256(sign),to:req.to,units:req.units,salt:random()};
    const r={intent,sign,signature:hexlify(crypto.sign(null,bytes(['PQC-BESU/Units/1',intent]),key))};
    verifyIntent(c,r);
    save(a[3],encryptFor(c,'intent',r,req.operators));
  }else if(cmd==='review'){
    const passwords=JSON.parse(stdin());assert(Array.isArray(passwords)&&passwords.length===2&&passwords.every(p=>typeof p==='string'&&p.length>=16));
    const key=load(a[1],passwords[0]),signer=load(a[2],passwords[1]);
    const s=decrypt(c,'state',read(a[3]),key);
    const record=decrypt(c,'intent',read(a[4]),key);
    const {next,transition}=advance(c,s,record);
    const index=c.keys.indexOf(publicKey(signer));
    assert(index>=0&&s.operators[index]===publicKey(key));
    const previous=read(a[5]);
    assert(previous.root===hash(s)&&previous.seq===s.seq);
    save(a[6]+'.state',encryptFor(c,'state',next,s.operators));
    save(a[6]+'.receipt',encryptFor(c,'receipt',record,[s.holders[record.intent.from].view,s.holders[record.intent.to].view,...s.operators]));
    save(a[6]+'.approval',approve(c,transition,signer));
  }else if(cmd==='request'){
    const data=combine(c,read(a[1]),read(a[2]));
    const {sender,nonce,version}=read(a[3]);
    assert(isHexString(sender,20)&&amount(version)>0n&&amount(nonce)>=0n);
    save(a[4],{op:'privateState',sender,version,tx:{chainId:73991,nonce,tip:1000000000,fee:3000000000,gas:900000,to:REGISTRY,value:0,data}});
  }else if(cmd==='finalize'){
    const key=encKey(),state=decrypt(c,'state',read(a[2]),key);
    checkState(c,state);
    const record=decrypt(c,'receipt',read(a[3]),key);
    verifyIntent(c,record);
    const signed=verifyV3(fs.readFileSync(a[4],'utf8').trim());
    assert(signed.op===OP.PRIVATE&&signed.network===c.network&&state.seq===record.intent.seq);
    const expected=header(c,record.intent.previous,hash(state),hash(record),state.seq);
    assert(signed.tx.data.startsWith(expected));
    const call=(method,...params)=>rpc(a[5],method,...params);
    assert.equal(Number(await call('eth_chainId')),73991);
    const receipt=await call('eth_getTransactionReceipt',signed.hash);
    assert(receipt?.status==='0x1'&&receipt.transactionHash===signed.hash,'Await successful receipt');
    const block=await call('eth_getBlockByNumber',receipt.blockNumber,false);
    assert(block.hash===receipt.blockHash&&block.transactions.includes(signed.hash));
    const values=await Promise.all(['root','seq','record'].map(k=>call('eth_getStorageAt',REGISTRY,slot(c.id,k),block.number)));
    assert(values[0]===hash(state)&&BigInt(values[1])===amount(state.seq)&&values[2]===hash(record),'Candidate is not the end-of-block state');
    const latest=await call('eth_getStorageAt',REGISTRY,slot(c.id,'root'),'latest');
    assert.equal(latest,values[0],'A later state is already active');
    save(a[6],encryptFor(c,'state',state,state.operators));
    console.log('Confirmed snapshot',state.seq,receipt.blockHash);
  }else if(cmd==='head'){
    const call=(method,...params)=>rpc(a[1],method,...params);
    assert.equal(Number(await call('eth_chainId')),73991);
    const block=await call('eth_getBlockByNumber',a[2]??'latest',false);
    const storage=k=>call('eth_getStorageAt',REGISTRY,k,block.number);
    const [root,seq,record,k0,k1]=await Promise.all(['root','seq','record','key0','key1'].map(n=>storage(slot(c.id,n))));
    assert.equal(k0,keccak256(c.keys[0]));assert.equal(k1,keccak256(c.keys[1]));
    assert.equal(await storage(keccak256(Buffer.from('BesuLab/Registry/v3/network'))),c.network);
    assert.equal((await call('eth_getBlockByNumber',block.number,false)).hash,block.hash);
    console.log(JSON.stringify({network:c.network,channel:c.id,root,seq:String(BigInt(seq)),record,block:block.number,blockHash:block.hash}));
  }else if(cmd==='open'||cmd==='disclose'){
    const key=encKey(),r=decrypt(c,'receipt',read(a[2]),key);
    verifyIntent(c,r);
    const confirmed=read(a[3]);
    assert(confirmed.network===c.network&&confirmed.channel===c.id);
    assert.equal(confirmed.record,hash(r));assert.equal(confirmed.seq,r.intent.seq);
    if(cmd==='open')console.log(JSON.stringify(r.intent));
    else save(a[5],encryptFor(c,'receipt',r,[a[4]]));
  }else throw Error('Unknown operation');
}
