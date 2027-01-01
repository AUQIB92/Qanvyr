// SPDX-License-Identifier: Apache-2.0
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {concat,encodeRlp,getBytes,hexlify,isHexString,keccak256,toBeHex} from 'ethers';
import {publicKey} from '../v3/wire.js';

export const bytes=x=>Buffer.from(JSON.stringify(x));
export const hash=x=>keccak256(bytes(x));
export const random=()=>hexlify(crypto.randomBytes(32));
export const pub=spki=>crypto.createPublicKey({key:getBytes(spki),format:'der',type:'spki'});
export const slot=(id,name)=>keccak256(encodeRlp([hexlify(Buffer.from('BesuLab/Registry/v3/private/'+name)),id]));
export function validate(c){
  for(const x of [c.network,c.id,c.root])assert(isHexString(x,32)&&BigInt(x)>0n);
  assert(c.keys.length===2&&c.keys[0]!==c.keys[1]);
  for(const k of c.keys)assert(isHexString(k,1974)&&pub(k).asymmetricKeyType==='ml-dsa-65'&&publicKey(pub(k))===k);
  return c;
}
export function install(reg,network,list){
  const seen=new Set();
  for(const c of list){
    if(c.mode==='zk-v1'){
      assert.deepEqual(Object.keys(c).sort(),['id','image','mode','network','root']);
      for(const x of [c.id,c.image,c.root])assert(isHexString(x,32)&&x===x.toLowerCase()&&BigInt(x)>0n);
      assert(c.network===network&&!seen.has(c.id));seen.add(c.id);
      reg[slot(c.id,'root')]=c.root;
      reg[slot(c.id,'image')]=c.image;
      const profile=slot(toBeHex(0,32),'zkEnabled');
      assert(!reg[profile]||reg[profile]===c.image,'Use a single reviewed ZK guest per release');
      reg[profile]=c.image;
      continue;
    }
    assert(c.mode===undefined&&c.id===c.id.toLowerCase());
    validate(c);
    assert(c.network===network&&!seen.has(c.id));seen.add(c.id);
    reg[slot(c.id,'root')]=c.root;
    c.keys.forEach((k,i)=>{reg[slot(c.id,'key'+i)]=keccak256(k);});
  }
}
function derive(secret,context){
  try{
    // The KEM ciphertext alone exceeds Node's HKDF info limit. Bind a fixed
    // digest here and authenticate the complete metadata again as GCM AAD.
    const info=crypto.createHash('sha384').update(context).digest();
    return Buffer.from(crypto.hkdfSync('sha384',secret,Buffer.alloc(0),info,32));
  }
  finally{secret.fill(0);}
}
// One independent envelope per reader, including fresh encapsulation and nonce.
export function seal(c,kind,value,reader){
  const key=pub(reader);
  assert(key.asymmetricKeyType==='ml-kem-768'&&publicKey(key)===reader);
  const {sharedKey,ciphertext}=crypto.encapsulate(key);
  const iv=crypto.randomBytes(12);
  const meta=['PQC-BESU/Disclosure/2',c.network,c.id,kind,keccak256(reader),hexlify(ciphertext),hexlify(iv)];
  const aad=bytes(meta),secret=derive(sharedKey,aad);
  try{
    const cipher=crypto.createCipheriv('aes-256-gcm',secret,iv);
    cipher.setAAD(aad);
    return {meta,data:hexlify(Buffer.concat([cipher.update(bytes(value)),cipher.final()])),tag:hexlify(cipher.getAuthTag())};
  }finally{secret.fill(0);}
}
export function open(c,kind,box,key){
  const {meta,data,tag}=box;
  assert(key.asymmetricKeyType==='ml-kem-768'&&isHexString(tag,16)&&isHexString(meta[5],1088)&&isHexString(meta[6],12));
  assert.deepEqual(meta,['PQC-BESU/Disclosure/2',c.network,c.id,kind,keccak256(publicKey(key)),meta[5],meta[6]]);
  const aad=bytes(meta),secret=derive(crypto.decapsulate(key,getBytes(meta[5])),aad);
  try{
    const d=crypto.createDecipheriv('aes-256-gcm',secret,getBytes(meta[6]),{authTagLength:16});
    d.setAAD(aad);d.setAuthTag(getBytes(tag));
    return JSON.parse(Buffer.concat([d.update(getBytes(data)),d.final()]).toString('utf8'));
  }finally{secret.fill(0);}
}
export function header(c,previous,next,record,seq){
  assert(previous!==next&&BigInt(seq)>0n);
  return concat([c.id,previous,next,record,toBeHex(seq,8)]);
}
function message(c,h){
  assert(isHexString(h,136)&&h.startsWith(c.id));
  return getBytes(concat([Buffer.from('PQC-BESU/PrivateState/1'),c.network,h]));
}
export function approve(c,h,key){
  const spki=publicKey(key);
  assert(c.keys.includes(spki));
  return {header:h,spki,sig:hexlify(crypto.sign(null,message(c,h),key))};
}
export function combine(c,first,second){
  assert.equal(first.header,second.header);
  const parts=[first.header];
  for(const k of c.keys){
    const a=[first,second].find(a=>a.spki===k);
    assert(a&&isHexString(a.sig,3309)&&crypto.verify(null,message(c,a.header),pub(k),getBytes(a.sig)));
    parts.push(k,a.sig);
  }
  return concat(parts);
}
