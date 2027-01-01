// SPDX-License-Identifier: Apache-2.0
// Read only the latest durable signature of each type, never the signing key.
import fs from "node:fs";
import {createHash,createPublicKey,verify} from "node:crypto";
import assert from "node:assert/strict";
import {keccak256,concat,decodeRlp,getBytes,toBeHex} from "ethers";
const read=name=>fs.readFileSync(process.argv[2]+"/"+name);
const sha=b=>createHash("sha256").update(b).digest("hex");
const genesis=read("chain/genesis.json"),roster=read("roster");
const [vanity,committee]=decodeRlp(JSON.parse(genesis).extraData);
assert.equal(sha(genesis),JSON.parse(read("prepared.json")).genesis);
assert.equal(vanity,"0x"+sha(roster));
const chain=toBeHex(JSON.parse(genesis).config.chainId);
assert.equal(chain,"0x012107");
const rows=roster.toString().trim().split("\n");
assert.equal(rows.length,5);
const signers=[],records=[];
for(const [i,line] of rows.entries()){
  const [node,,vote]=line.split(" ");
  if(i===4){assert.equal(vote,"-");continue}
  const der=Buffer.from(vote,"base64");
  const key=createPublicKey({key:der,type:"spki",format:"der"});
  assert.equal(key.asymmetricKeyType,"ml-dsa-65");
  const address="0x"+keccak256(node).slice(-40);
  const id=keccak256(concat([chain,node,der]));
  signers.push(address);
  for(const type of [18,19,20,21,255]){
    const data=read("node"+i+"/votes/"+type);
    if(!data.length){records.push({address,type,present:false});continue}
    assert.equal(data.length,3398);
    const height=data.readBigUInt64BE(),round=data.readUInt32BE(8);
    assert(height>0n && round<2**31);
    const seal=data.subarray(44);
    assert.equal(seal.subarray(0,3).toString("hex"),"010001");
    assert.equal("0x"+seal.subarray(3,35).toString("hex"),id);
    assert.equal(seal.readBigUInt64BE(35),0n);
    assert.equal(seal.readUInt16BE(43),3309);
    const valid=(kind,domain)=>verify(null,getBytes(concat([Buffer.from("PQC-BESU/QBFT/v1"),
      "0x03",chain,domain,toBeHex(kind,1),data.subarray(0,44),id,toBeHex(0,8)])),key,seal.subarray(45));
    assert(valid(type,"0x"+sha(genesis)));
    assert(!valid(type===255?20:255,"0x"+sha(genesis)));
    assert(!valid(type,new Uint8Array(32)));
    records.push({address,type,height:String(height),round,verified:true,wrongDomainRejected:true,wrongTypeRejected:true});
  }
}
assert.deepEqual(signers.sort(),committee.sort());
assert.equal(new Set(records.filter(x=>x.verified).map(x=>x.type)).size,5);
console.log(JSON.stringify({at:new Date(),genesis:sha(genesis),records},null,2));
