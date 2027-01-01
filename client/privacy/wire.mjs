// SPDX-License-Identifier: Apache-2.0
import crypto from 'node:crypto';
import {concat,getBytes,hexlify,isHexString} from 'ethers';
import {createWire,OP as core} from '../v3/wire.js';
export * from '../v3/wire.js';
export const OP=Object.freeze({...core,PRIVATE:3,ZK:4});
const extension={
  maxBytes:1056768,
  limit:op=>op===OP.ZK?1048576:150000,
  validate({op,version,reserved,replacement,b,tx,network,need,text,pub}){
  if(op===OP.ZK){
    const data=getBytes(tx.data);
    need(version>0n&&reserved&&replacement==='0x'&&b==='0x'&&BigInt(tx.value)===0n&&data.length>136,'ZK');
    for(const p of [0,32,64,96,128])need(data.subarray(p,Math.min(p+32,136)).some(x=>x!==0),'ZK_ZERO');
    need(!Buffer.from(data.subarray(32,64)).equals(data.subarray(64,96)),'ZK_ROOT');
  }
  else if(op===OP.PRIVATE){
    need(version>0n&&reserved&&replacement==='0x'&&b==='0x'&&BigInt(tx.value)===0n&&isHexString(tx.data,10702),'PRIVATE');
    const d=getBytes(tx.data),msg=getBytes(concat([text('PQC-BESU/PrivateState/1'),network,d.slice(0,136)]));
    for(const offset of [0,32,64,96,128])need(d.slice(offset,Math.min(offset+32,136)).some(x=>x!==0),'PRIVATE_ZERO');
    need(!Buffer.from(d.slice(32,64)).equals(d.slice(64,96)),'PRIVATE_ROOT');
    for(const offset of [136,5419])need(crypto.verify(null,msg,pub(hexlify(d.slice(offset,offset+1974))),d.slice(offset+1974,offset+5283)),'PRIVATE_APPROVAL');
    need(!Buffer.from(d.slice(136,2110)).equals(d.slice(5419,7393)),'PRIVATE_DUPLICATE');
  }
    else throw Error('V3_OP');
  }
};
export const {signV3,verifyV3}=createWire(extension);
