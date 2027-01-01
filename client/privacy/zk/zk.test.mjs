// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {toBeHex,keccak256} from 'ethers';
import {authorize,pack,unpack,signIntent} from './wallet.mjs';
import {vector,preflight} from './preflight.mjs';
import {confirm} from './settlement.mjs';
import {install,slot,header} from '../channel.mjs';
import {OP,REGISTRY,deriveAddress,publicKey,signV3,slots} from '../wire.mjs';

const word=n=>toBeHex(n,32);
const c={mode:'zk-v1',id:word(1),network:word(2),image:word(3),root:word(4)};
const keys=[0,1].map(()=>generateKeyPairSync('ml-dsa-65').privateKey);
const sender=deriveAddress(publicKey(keys[0]));
test('genesis pins one approved image and excludes operator keys',()=>{
  const storage={};install(storage,c.network,[c]);
  assert.equal(storage[slot(word(0),'zkEnabled')],c.image);
  assert.equal(storage[slot(c.id,'image')],c.image);
  assert.equal(storage[slot(c.id,'key0')],undefined);
  assert.throws(()=>install({},c.network,[{...c,keys:[]}]));
  assert.throws(()=>install({},c.network,[c,{...c,id:word(5),image:word(6)}]));
});
test('scoped disclosure requires both signatures for this root, recipient and quantity',()=>{
  const dir={...c,members:keys.map((k,i)=>({sign:publicKey(k),owner:word(i+7)}))};
  const i={from:0,to:1,amount:'7',previous:c.root,recipient:word(8),sender,version:'1',nonce:'0'};
  const a=signIntent(dir,i,keys[0]);
  assert.throws(()=>authorize(dir,a,c.root));
  a.consent=signIntent(dir,i,keys[1],true).signature;
  assert.deepEqual(authorize(dir,a,c.root),i);
  assert.throws(()=>authorize(dir,a,word(9)));
  assert.throws(()=>authorize(dir,{...a,intent:{...i,amount:'8'}},c.root));
  assert.throws(()=>signIntent(dir,{...i,recipient:word(9)},keys[0]));
});
test('encrypted state is reader, domain and purpose bound',()=>{
  const key=generateKeyPairSync('ml-kem-768').privateKey;
  const box=pack(c,'state',{balance:'7'},publicKey(key));
  assert.deepEqual(unpack(c,'state',box,key),{balance:'7'});
  assert.throws(()=>unpack(c,'candidate',box,key));
  assert.throws(()=>unpack({...c,id:word(7)},'state',box,key));
  assert.throws(()=>unpack(c,'state',box,generateKeyPairSync('ml-kem-768').privateKey));
  assert.throws(()=>unpack(c,'state',{...box,tag:toBeHex(0,16)},key));
});
test('release preflight rejects a program that exits successfully without verifying',()=>{
  mkdirSync('runs',{recursive:true});
  const dir=mkdtempSync(resolve('runs','zk-protocol-'));
  try{
    const {input,journal}=vector();
    assert.equal(input.length,804);assert.equal(journal.length,168);
    const file=dir+'/verifier',script='#!/bin/sh\n/bin/cat >/dev/null\nprintf V\n';
    writeFileSync(file,script,{mode:0o700});
    const sha=createHash('sha256').update(script).digest('hex');
    assert.throws(()=>preflight(file,sha,Buffer.concat([Buffer.alloc(32),journal,Buffer.alloc(1)])));
  }finally{rmSync(dir,{recursive:true});}
});
test('settlement checks the signed header, inclusion, receipt and latest state using simulated RPC',async()=>{
  const next=word(5),record=word(6);
  const tx={chainId:73991,nonce:0,tip:1,fee:2000000000,gas:24000000,to:REGISTRY,value:0,
    data:header(c,c.root,next,record,'1')+'ab'};
  // This checks envelope and settlement only. No STARK is created here.
  const raw=signV3(keys[0],c.network,sender,1,tx,{op:OP.ZK});
  const hash=keccak256(raw),block={hash:word(7),transactions:[hash],number:'0x1'};
  const receipt={transactionHash:hash,status:'0x1',blockHash:block.hash,blockNumber:block.number};
  const storage={[slots.network]:c.network};
  for(const [k,v] of Object.entries({root:next,record,image:c.image,seq:word(1)}))storage[slot(c.id,k)]=v;
  const call=async(method,...args)=>({
    eth_chainId:73991,eth_getTransactionReceipt:receipt,eth_getBlockByNumber:block,
    eth_getStorageAt:storage[args[1]]??word(0)
  })[method];
  const finalize=()=>confirm({...c,seq:'0'},c.root,next,raw,null,call);
  assert.equal(await finalize(),block.hash);
  receipt.status='0x0';await assert.rejects(finalize);receipt.status='0x1';
  storage[slot(c.id,'record')]=word(11);await assert.rejects(finalize);
  storage[slot(c.id,'record')]=record;block.transactions=[];await assert.rejects(finalize);
});

import {publish} from './storage.mjs';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {confirmSequence} from './settlement.mjs';

test('atomic snapshot publication never overwrites the prior version',()=>{
  mkdirSync('runs',{recursive:true});
  const dir=mkdtempSync(resolve('runs','zk-atomic-'));
  try{
    const file=dir+'/snapshot';
    publish(file,{seq:'1'});
    assert.throws(()=>publish(file,{seq:'2'}),{code:'EEXIST'});
    assert.equal(statSync(file).mode&0o777,0o600);
    assert.deepEqual(JSON.parse(readFileSync(file)),{seq:'1'});
    assert.deepEqual(readdirSync(dir),['snapshot']);
  }finally{rmSync(dir,{recursive:true});}
});

test('recovery enforces signed order, per-block commitments and latest root',async()=>{
  const roots=[c.root,word(10),word(11),word(12)];
  const steps=[1,2,3].map(i=>{
    const tx={chainId:73991,nonce:i-1,tip:1,fee:2000000000,gas:24000000,to:REGISTRY,value:0,
      data:header(c,roots[i-1],roots[i],word(20+i),String(i))+'01'};
    return {raw:signV3(keys[0],c.network,sender,1,tx,{op:OP.ZK}),next:roots[i]};
  });
  const hashes=steps.map(x=>keccak256(x.raw));
  const b1={hash:word(71),number:'0x1',transactions:hashes.slice(0,2)};
  const b2={hash:word(72),number:'0x2',transactions:hashes.slice(2)};
  const blocks={'0x1':b1,'0x2':b2,latest:b2};
  const call=async(method,...args)=>{
    if(method==='eth_chainId')return '73991';
    if(method==='eth_getBlockByNumber')return blocks[args[0]];
    if(method==='eth_getTransactionReceipt'){
      const b=args[0]===hashes[2]?b2:b1;
      return {status:'0x1',transactionHash:args[0],blockNumber:b.number,blockHash:b.hash};
    }
    const seq=args[2]==='0x1'?2:3;
    const storage={[slots.network]:c.network};
    for(const [k,v] of Object.entries({root:roots[seq],record:word(20+seq),image:c.image,seq:word(seq)}))
      storage[slot(c.id,k)]=v;
    return storage[args[1]]??word(0);
  };
  const recover=list=>confirmSequence({...c,seq:'0'},c.root,list,null,call);
  assert.equal(await recover(steps),b2.hash);
  await assert.rejects(recover(steps.slice(0,2)));
  await assert.rejects(recover([steps[0],steps[2]]));
  await assert.rejects(recover([steps[1],steps[0],steps[2]]));
  b1.transactions.reverse();
  await assert.rejects(recover(steps));
});
