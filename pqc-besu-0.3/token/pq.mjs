import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s, slh_dsa_sha2_128f } from '@noble/post-quantum/slh-dsa.js';
import { concat, decodeRlp, encodeRlp, getBytes, hexlify, keccak256, toBeHex, toUtf8Bytes } from 'ethers';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const algorithms = [ml_dsa65, slh_dsa_sha2_128s, slh_dsa_sha2_128f];
const headers = ['308207b2300b0609608648016503040312038207a100',
                 '3030300b0609608648016503040314032100','3030300b0609608648016503040315032100'];
export const address = spki => keccak256(spki).slice(-40).replace(/^/,'0x');
export function generate() {
  return algorithms.map((algo,i) => {
    const {publicKey, secretKey} = algo.keygen();
    const spki = concat(['0x'+headers[i],publicKey]);
    return {i, sender:address(spki), spki, secret:hexlify(secretKey)};
  });
}
export function registry(file) {
  const src = fs.readFileSync(file,'utf8');
  const domain = '0x'+src.match(/NET="([0-9a-f]{64})"/)[1];
  const rows = [...src.matchAll(/"([012]),(0x[\da-f]{40}),([\da-f]+)"/gi)]
    .map(([,id,sender,key]) => ({i:Number(id),sender:sender.toLowerCase(),spki:'0x'+key}));
  return {domain,rows};
}
function message(domain,i,sender,body) {
  return getBytes(concat([toUtf8Bytes('BesuLab/PQ/v2'),domain,'0x71',toBeHex(i),sender,body]));
}
export function sign(key,domain,nonce,to,data) {
  const {i,sender,secret} = key;
  const body = encodeRlp([toBeHex(73991),nonce ? toBeHex(nonce) : '0x','0x01',
      toBeHex(2000000000),toBeHex(3000000),to ?? '0x','0x',data,[]]);
  const proof = algorithms[i].sign(message(domain,i,sender,body),getBytes(secret));
  return concat(['0x71',encodeRlp([sender,body,hexlify(proof)])]);
}
// Interoperability check for lab-generated envelopes. Besu enforces transaction validity.
export function verify(raw,{domain,rows}) {
  assert.equal(raw.slice(0,4),'0x71');
  const [sender,body,sig] = decodeRlp('0x'+raw.slice(4));
  const {i,spki} = rows.find(k=>k.sender===sender);
  assert.equal(address(spki),sender);
  assert.ok(spki.startsWith('0x'+headers[i]));
  const publicKey = getBytes('0x'+spki.slice(2+headers[i].length));
  assert.ok(algorithms[i].verify(getBytes(sig),message(domain,i,sender,body),publicKey),'invalid proof');
  const [chain,n,tip,fee,gas,to,value,data,list] = decodeRlp(body);
  assert.equal(Number(chain),73991);
  assert.deepEqual(list,[]);
  return {from:sender,nonce:n==='0x'?0:Number(n),to:to==='0x'?undefined:to,data,gas,tip,fee,value};
}
export function fixtures() {
  const reg = registry('../vectors/Registry.java');
  for(let i=0;i<3;i++) {
    const read = name=>fs.readFileSync('../vectors/'+name+i,'utf8').trim();
    assert.equal(verify(read('valid'),reg).from,reg.rows[i].sender);
    for(const name of ['bad','altered','short']) assert.throws(()=>verify(read(name),reg));
  }
  console.log('Besu vectors: 3 verified, 9 rejected');
}
