// Experimental v3 registry transition reference model. Not wired into Besu consensus.
import crypto from 'node:crypto';
import {encodeRlp, getBytes, hexlify, isHexString, keccak256, toBeHex} from 'ethers';
const SCHEME='0x00'; // ML-DSA-65 only
const CHAIN_ID=73991;
const TAG=hexlify(Buffer.from('BesuLab/Registry/v3'));
const ADDR_TAG=hexlify(Buffer.from('BesuLab/Address/v3'));
const STATE_TAG=hexlify(Buffer.from('BesuLab/RegistryState/v3'));
const UINT64=(1n<<64n)-1n;
function need(ok, reason){if(!ok)throw Error('REGISTRY_'+reason);}
function uint(n){need(typeof n==='bigint'||Number.isSafeInteger(n),'INTEGER');n=BigInt(n);need(n>=0n&&n<=UINT64,'INTEGER');return n===0n?'0x':toBeHex(n);}
function canonicalPub(spki){
  need(typeof spki==='string'&&spki.length<=8194&&isHexString(spki,true),'KEY');
  let pub;try{pub=crypto.createPublicKey({format:'der',type:'spki',key:getBytes(spki)});}catch{throw Error('REGISTRY_KEY');}
  need(pub.asymmetricKeyType==='ml-dsa-65'&&hexlify(pub.export({format:'der',type:'spki'}))===spki,'KEY');
  return pub;
}
export function publicKey(key){return hexlify((key.type==='public'?key:crypto.createPublicKey(key)).export({format:'der',type:'spki'}));}
export function deriveAddress(spki){canonicalPub(spki);return '0x'+keccak256(encodeRlp([ADDR_TAG,SCHEME,spki])).slice(-40);}
function proof(key,bytes){return hexlify(crypto.sign(null,bytes,key));}
function verify(spki,bytes,sig){return isHexString(sig,3309)&&crypto.verify(null,bytes,canonicalPub(spki),getBytes(sig));}
function checkNetwork(network){need(isHexString(network,32)&&network!=='0x'+'00'.repeat(32)&&network===network.toLowerCase(),'NETWORK');}
function msg(network,role,address,oldVersion,newVersion,height,oldCommit,newSpki){
  checkNetwork(network);
  return getBytes(encodeRlp([TAG,uint(CHAIN_ID),network,hexlify(Buffer.from(role)),address,SCHEME,uint(oldVersion),uint(newVersion),uint(height),oldCommit,newSpki]));
}
export function bootstrap(network,key){
  const spki=publicKey(key),address=deriveAddress(spki);
  return {address,spki,proof:proof(key,msg(network,'genesis-possession',address,0,1,0,'0x',spki))};
}
export function rotation(network,record,oldKey,newKey,height){
  const spki=publicKey(newKey),version=record.version+1n;
  const bytes=role=>msg(network,role,record.address,record.version,version,height,record.commitment,spki);
  return {address:record.address,version,height:BigInt(height),spki,approval:proof(oldKey,bytes('rotation-approval')),possession:proof(newKey,bytes('rotation-possession'))};
}
export class Registry {
  #network; #records=new Map(); #used=new Set(); #reserved; #height=0n;
  constructor(network,entries=[],reserved=[]){
    checkNetwork(network);this.#network=network;
    need(Array.isArray(reserved)&&reserved.every(a=>isHexString(a,20)&&a===a.toLowerCase()),'RESERVED');
    this.#reserved=new Set(reserved);
    for(const e of entries){
      const address=deriveAddress(e.spki),commitment=keccak256(e.spki);
      need(e.address===address,'ADDRESS');
      need(BigInt(address)>0xffffn&&!this.#reserved.has(address),'RESERVED');
      need(!this.#records.has(address)&&!this.#used.has(commitment),'DUPLICATE');
      need(verify(e.spki,msg(network,'genesis-possession',address,0,1,0,'0x',e.spki),e.proof),'POSSESSION');
      this.#records.set(address,Object.freeze({address,spki:e.spki,commitment,version:1n,activeSince:0n}));
      this.#used.add(commitment);
    }
  }
  get(address){return this.#records.get(address);}
  // Reference protocol orders rotations exactly as the containing block orders actions.
  applyRotation(op,height){
    uint(height);height=BigInt(height);
    need(height>=this.#height&&height>0n&&op.height===height,'HEIGHT');
    const old=this.get(op.address);need(old,'UNKNOWN');
    need(op.version===old.version+1n,'VERSION');
    canonicalPub(op.spki);const commitment=keccak256(op.spki);
    need(!this.#used.has(commitment),'KEY_REUSE');
    const bytes=role=>msg(this.#network,role,old.address,old.version,op.version,height,old.commitment,op.spki);
    need(verify(old.spki,bytes('rotation-approval'),op.approval),'APPROVAL');
    need(verify(op.spki,bytes('rotation-possession'),op.possession),'POSSESSION');
    this.#records.set(old.address,Object.freeze({address:old.address,spki:op.spki,commitment,version:op.version,activeSince:height}));
    this.#used.add(commitment);this.#height=height;
    return this.get(old.address);
  }
  // A commitment to the model's contents, NOT the Ethereum state root or a Merkle proof.
  commitment(){
    const records=[...this.#records.values()].sort((a,b)=>a.address<b.address?-1:a.address>b.address?1:0).map(r=>[r.address,SCHEME,uint(r.version),uint(r.activeSince),r.spki,r.commitment]);
    return keccak256(encodeRlp([STATE_TAG,uint(CHAIN_ID),this.#network,uint(this.#height),[...this.#reserved].sort(),records,[...this.#used].sort()]));
  }
}
