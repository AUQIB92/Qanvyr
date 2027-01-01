// Private fresh-chain v3 envelope; distinct from the immutable 0x71 vectors.
import crypto from 'node:crypto';
import {concat,decodeRlp,encodeRlp,getBytes,hexlify,isHexString,keccak256,toBeHex,zeroPadValue} from 'ethers';
import {bootstrap,deriveAddress,publicKey,Registry} from '../registry.js';
import {transactionBody} from '../wire.js';
export const TYPE='0x72', REGISTRY='0x000000000000000000000000000000000000f071';
export const OP=Object.freeze({SEND:0,ENROLL:1,ROTATE:2});
const tag=hexlify(Buffer.from('BesuLab/Tx/v3'));
const UINT64=(1n<<64n)-1n;
const text=s=>hexlify(Buffer.from(s));
const need=(ok,reason)=>{if(!ok)throw Error('V3_'+reason);};
const integer=n=>{need(typeof n==='bigint'||Number.isSafeInteger(n),'INTEGER');n=BigInt(n);need(n>=0n&&n<=UINT64,'INTEGER');return n===0n?'0x':toBeHex(n);};
const scalar=x=>{need(typeof x==='string'&&isHexString(x,true),'SCALAR');const n=x==='0x'?0n:BigInt(x);need(integer(n)===x,'SCALAR');return n;};
const networkOk=n=>isHexString(n,32)&&BigInt(n)!==0n&&n===n.toLowerCase();
export const slots={profile:keccak256(text('BesuLab/Registry/v3/extension')),network:keccak256(text('BesuLab/Registry/v3/network')),
  version:a=>keccak256(encodeRlp([text('BesuLab/Registry/v3/version'),a])),
  commitment:a=>keccak256(encodeRlp([text('BesuLab/Registry/v3/commitment'),a])),
  height:a=>keccak256(encodeRlp([text('BesuLab/Registry/v3/height'),a])),
  used:h=>keccak256(encodeRlp([text('BesuLab/Registry/v3/used'),h]))};
const validAddress=a=>isHexString(a,20)&&a===a.toLowerCase()&&BigInt(a)>65535n;
function message(role,fields){return getBytes(encodeRlp([tag,text(role),TYPE,...fields]));}
function pub(spki){need(isHexString(spki,true)&&spki.length<=8194,'KEY');let p;try{p=crypto.createPublicKey({key:getBytes(spki),format:'der',type:'spki'});}catch{throw Error('V3_KEY');}need(p.asymmetricKeyType==='ml-dsa-65'&&publicKey(p)===spki,'KEY');return p;}
function verifySig(spki,data,sig){need(isHexString(sig,3309)&&crypto.verify(null,data,pub(spki),getBytes(sig)),'SIGNATURE');}
export function createWire(extension=null){
const limit=op=>extension?.limit(op)??150000;
function signV3(key,network,sender,version,tx,{op=OP.SEND,newKey}={}){
  need(networkOk(network)&&validAddress(sender),'NETWORK_OR_SENDER');
  const current=publicKey(key),replacement=newKey?publicKey(newKey):'0x';
  const fields=[sender,transactionBody(tx,limit(op)),network,integer(version),integer(op),current,replacement];
  const a=hexlify(crypto.sign(null,message('authorize',fields),key));
  const b=newKey?hexlify(crypto.sign(null,message('replacement-possession',fields),newKey)):'0x';
  const raw=concat([TYPE,encodeRlp([...fields,a,b])]);
  verifyV3(raw);return raw;
}
function verifyV3(raw){
  need(typeof raw==='string'&&raw.length<=2*(extension?.maxBytes??150000)+2&&raw.startsWith(TYPE)&&raw===raw.toLowerCase(),'FORMAT');
  const f=decodeRlp('0x'+raw.slice(4));need(Array.isArray(f)&&f.length===9&&f.every(x=>typeof x==='string'),'FORMAT');
  need(concat([TYPE,encodeRlp(f)])===raw,'CANONICAL');
  const [sender,body,network,vers,opcode,current,replacement,a,b]=f;
  need(networkOk(network)&&validAddress(sender),'NETWORK_OR_SENDER');
  const version=scalar(vers),op=Number(scalar(opcode));
  need(limit(op)>150000||raw.length<=300002,'SIZE');
  const values=decodeRlp(body);need(Array.isArray(values)&&values.length===9&&values.slice(0,8).every(x=>typeof x==='string'),'BODY');
  const [chainId,nonce,tip,fee,gas,to,value,data]=values.map(x=>x==='0x'?0:x);
  const tx={chainId,nonce,tip,fee,gas,to:to||null,value,data:data||'0x'};
  need(transactionBody(tx,limit(op))===body,'BODY');
  const reserved=tx.to===REGISTRY;
  if(op===OP.SEND)need(version>0n&&!reserved&&replacement==='0x'&&b==='0x','SEND');
  else if(op===OP.ENROLL)need(version===0n&&reserved&&BigInt(tx.nonce)===0n&&deriveAddress(current)===sender&&replacement==='0x'&&b==='0x','ENROLL');
  else if(op===OP.ROTATE)need(version>0n&&version<UINT64&&reserved&&replacement!=='0x'&&current!==replacement,'ROTATE');
  else if(extension)extension.validate({op,version,reserved,replacement,b,tx,network,need,text,pub});
  else throw Error('V3_OP');
  if(op===OP.ENROLL||op===OP.ROTATE)need(BigInt(tx.value)===0n&&tx.data==='0x','OP_BODY');
  const fields=f.slice(0,7);verifySig(current,message('authorize',fields),a);
  if(op===OP.ROTATE)verifySig(replacement,message('replacement-possession',fields),b);
  return {sender,network,version,op,tx,current,replacement,hash:keccak256(raw)};
}
return {signV3,verifyV3};
}
export const {signV3,verifyV3}=createWire();
// Genesis entries are independently checked before constructing the alloc. The state itself is the trust anchor.
export function genesisRegistry(network,entries){
  need(networkOk(network),'NETWORK');new Registry(network,entries,[REGISTRY]);
  const storage={[slots.network]:network};
  for(const e of entries){const h=keccak256(e.spki);storage[slots.version(e.address)]=zeroPadValue('0x01',32);storage[slots.commitment(e.address)]=h;storage[slots.used(h)]=zeroPadValue('0x01',32);}
  return {[REGISTRY]:{balance:'0x0',nonce:'0x1',code:'0x00',storage}};
}
export {bootstrap,deriveAddress,publicKey};
