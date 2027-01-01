import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {bootstrap,deriveAddress,Registry,rotation,publicKey} from './registry.js';
const key=()=>crypto.generateKeyPairSync('ml-dsa-65').privateKey;
const network='0x'+'aa'.repeat(32), other='0x'+'bb'.repeat(32);
const a=key(),b=key(),c=key();
const ea=bootstrap(network,a),eb=bootstrap(network,b);
const fresh=()=>new Registry(network,[ea]);
test('v3 genesis proof, canonical key, reserved address, duplicate and domain',()=>{
  assert.equal(deriveAddress(publicKey(a)),ea.address);
  assert.equal(fresh().get(ea.address).version,1n);
  assert.throws(()=>new Registry(other,[ea]),/POSSESSION/);
  assert.throws(()=>new Registry(network,[ea,ea]),/DUPLICATE/);
  assert.throws(()=>new Registry(network,[ea],[ea.address]),/RESERVED/);
  assert.throws(()=>new Registry(network,[{...ea,address:eb.address}]),/ADDRESS/);
  assert.throws(()=>new Registry(network,[{...ea,spki:ea.spki+'00'}]),/KEY/);
});
test('v3 rotation preserves address and deterministic commitment',()=>{
  const r=fresh(),s=fresh(),before=r.commitment();
  const op=rotation(network,r.get(ea.address),a,b,7);
  const binding=r.applyRotation(op,7);s.applyRotation(op,7);
  assert.equal(binding.address,ea.address);assert.equal(binding.version,2n);assert.equal(binding.activeSince,7n);
  assert.equal(binding.spki,publicKey(b));assert.notEqual(r.commitment(),before);assert.equal(r.commitment(),s.commitment());
  assert.throws(()=>r.applyRotation(op,7),/VERSION/);
  assert.throws(()=>r.applyRotation(rotation(network,binding,a,c,8),8),/APPROVAL/);
  assert.throws(()=>r.applyRotation(rotation(network,binding,b,a,8),8),/KEY_REUSE/);
});
test('v3 rejects tampering and leaves commitment unchanged',()=>{
  const r=fresh(),record=r.get(ea.address),before=r.commitment();
  const op=rotation(network,record,a,b,7);
  for(const [altered,height] of [[{...op,approval:op.possession},7],[{...op,possession:op.approval},7],[{...op,height:8n},8],[{...op,version:3n},7],[rotation(other,record,a,b,7),7],[{...op,spki:publicKey(c)},7]]){
    assert.throws(()=>r.applyRotation(altered,height));assert.equal(r.commitment(),before);
  }
});
test('v3 same-height ordering and genesis order independence',()=>{
  const r=fresh();r.applyRotation(rotation(network,r.get(ea.address),a,b,7),7);
  r.applyRotation(rotation(network,r.get(ea.address),b,c,7),7);
  assert.equal(r.get(ea.address).version,3n);
  assert.throws(()=>r.applyRotation(rotation(network,r.get(ea.address),c,key(),6),6),/HEIGHT/);
  assert.equal(new Registry(network,[ea,eb]).commitment(),new Registry(network,[eb,ea]).commitment());
  const s=new Registry(network,[ea,eb]);
  assert.throws(()=>s.applyRotation(rotation(network,s.get(ea.address),a,b,7),7),/KEY_REUSE/);
});
