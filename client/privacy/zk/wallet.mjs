// SPDX-License-Identifier: Apache-2.0
import {createPrivateKey,sign,verify} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {getBytes,hexlify} from 'ethers';
import {publicKey} from '../../v3/wire.js';
import {open,seal,pub,bytes} from '../channel.mjs';

import {check,pinned} from './integrity.mjs';
export {check};
export function directory(){
  const c=JSON.parse(pinned(process.env.PQ_ZK_DIRECTORY,process.env.PQ_ZK_DIRECTORY_SHA256));
  check([c.network,c.id,c.image].every(x=>/^0x[0-9a-f]{64}$/.test(x)&&BigInt(x)>0n));
  check(c.members.length===16&&pub(c.coordinator).asymmetricKeyType==='ml-kem-768');
  const unique=new Set([c.coordinator]);
  for(const m of c.members){
    check(/^0x[0-9a-f]{64}$/.test(m.owner)&&BigInt(m.owner)>0n);
    check(pub(m.sign).asymmetricKeyType==='ml-dsa-65'&&pub(m.view).asymmetricKeyType==='ml-kem-768');
    for(const k of [m.view,m.sign])check(publicKey(pub(k))===k);
    for(const k of [m.owner,m.view,m.sign]){check(!unique.has(k));unique.add(k);}
  }
  return c;
}
export function unlock(path,kind='ml-kem-768'){
  check(!process.stdin.isTTY&&(statSync(path).mode&0o077)===0);
  const pem=readFileSync(path,'utf8');
  check(pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'));
  const passphrase=readFileSync(0,'utf8').trim();
  check(passphrase.length>=16);
  const key=createPrivateKey({key:pem,passphrase});
  check(key.asymmetricKeyType===kind);
  return key;
}
export function pack(s,kind,value,to){return seal(s,'zk-v1/'+kind,value,to);}
export function unpack(s,kind,box,key){return open(s,'zk-v1/'+kind,box,key);}
export function intentBytes(c,i){
  const {from,to,amount,previous,recipient,sender,version,nonce}=i;
  check([from,to].every(j=>Number.isInteger(j)&&j>=0&&j<16)&&from!==to);
  check(c.members[to].owner===recipient&&/^0x[0-9a-f]{64}$/.test(previous));
  check(/^0x[0-9a-f]{40}$/.test(sender)&&BigInt(sender)>65535n);
  for(const n of [amount,version,nonce])check(typeof n==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(n)&&BigInt(n)<2n**64n);
  check(BigInt(amount)>0n&&BigInt(version)>0n);
  return bytes(['PQZ1/scope',c.network,c.id,c.image,process.env.PQ_ZK_DIRECTORY_SHA256,
    from,to,amount,previous,recipient,sender,version,nonce]);
}
export function signIntent(c,i,key,recipient=false){
  const msg=intentBytes(c,i);
  check(publicKey(key)===c.members[recipient?i.to:i.from].sign);
  return {intent:i,signature:hexlify(sign(null,msg,key))};
}
export function authorize(c,{intent,signature,consent},previous){
  const msg=intentBytes(c,intent);
  check(intent.previous===previous&&verify(null,msg,pub(c.members[intent.from].sign),getBytes(signature)));
  check(verify(null,msg,pub(c.members[intent.to].sign),getBytes(consent)));
  return intent;
}
