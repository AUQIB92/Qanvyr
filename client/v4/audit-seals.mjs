// Read-only independent verifier for the fixed committee Cancun lab.
import fs from "node:fs";
import assert from "node:assert/strict";
import {createHash,createPublicKey,verify} from "node:crypto";
import {concat,decodeRlp,encodeRlp,getBytes,keccak256,toBeHex,toQuantity} from "ethers";
const dir=process.argv[2];
const last=Number(process.argv[3]);
assert(Number.isSafeInteger(last)&&last>0);
const read=f=>fs.readFileSync(dir+"/"+f);
const prepared=JSON.parse(read("prepared.json"));
const genesis=read("chain/genesis.json"),roster=read("roster");
const sha=data=>createHash("sha256").update(data).digest("hex");
assert.equal(sha(genesis),prepared.genesis);
const extra=decodeRlp(JSON.parse(genesis).extraData);
assert.equal(extra[0],"0x"+sha(roster));
const committee=extra[1].slice().sort();
const members=new Map();
const rows=roster.toString().trim().split("\n");
assert.equal(rows.length,5);
for(const [i,row] of rows.entries()){
  const [node,,vote]=row.split(" ");
  if(i===4){assert.equal(vote,"-");continue}
  const spki=Buffer.from(vote,"base64");
  const address="0x"+keccak256(node).slice(-40);
  const id=keccak256(concat(["0x012107",node,spki]));
  const key=createPublicKey({key:spki,type:"spki",format:"der"});
  assert.equal(key.asymmetricKeyType,"ml-dsa-65");
  members.set(id,{address,key,count:0});
}
assert.deepEqual(Array.from(members.values(),m=>m.address).sort(),committee);
const scalar=x=>BigInt(x)===0n?"0x":toBeHex(BigInt(x));
const counts={blocks:0,seals:0,nonZeroRounds:0};
const digest=createHash("sha256");
let previous;
function audit(b,h){
  assert.equal(Number(b.number),h);
  if(previous)assert.equal(b.parentHash,previous);
  const [vanity,validators,vote,round,seals]=decodeRlp(b.extraData);
  assert.deepEqual(validators.slice().sort(),committee);
  assert.deepEqual(vote,[]);
  const hash=r=>keccak256(encodeRlp([b.parentHash,b.sha3Uncles,b.miner,b.stateRoot,b.transactionsRoot,
    b.receiptsRoot,b.logsBloom,...[b.difficulty,b.number,b.gasLimit,b.gasUsed,b.timestamp].map(scalar),
    encodeRlp([vanity,validators,vote,r,[]]),b.mixHash,b.nonce,scalar(b.baseFeePerGas),
    b.withdrawalsRoot,scalar(b.blobGasUsed),scalar(b.excessBlobGas),b.parentBeaconBlockRoot]));
  assert.equal(hash("0x"),b.hash);
  const payload=hash(round);
  const n=round==="0x"?0:Number(round);
  if(n)counts.nonZeroRounds++;
  assert(n<=2147483647);
  const seen=new Set();
  for(const value of seals){
    const seal=Buffer.from(getBytes(value));
    assert.equal(seal.length,3354);
    assert.equal(seal.subarray(0,3).toString("hex"),"010001");
    assert.equal(seal.readBigUInt64BE(35),0n);
    assert.equal(seal.readUInt16BE(43),3309);
    const id="0x"+seal.subarray(3,35).toString("hex");
    const m=members.get(id);
    assert(m&&!seen.has(id));
    const message=concat([Buffer.from("PQC-BESU/QBFT/v1"),"0x03012107","0x"+prepared.genesis,"0xff",
      toBeHex(h,8),toBeHex(n,4),payload,id,toBeHex(0,8)]);
    assert(verify(null,getBytes(message),m.key,seal.subarray(45)),"Invalid ML-DSA commit seal at "+h);
    m.count++;seen.add(id);counts.seals++;
  }
  assert(seen.size>=3);
  previous=b.hash;
  digest.update(b.hash+"\n");
  counts.blocks++;
}
for(let start=1;start<=last;start+=16){
  const batch=Array.from({length:Math.min(16,last-start+1)},(_,i)=>({id:start+i,jsonrpc:"2.0",method:"eth_getBlockByNumber",params:[toQuantity(start+i),false]}));
  const response=await fetch("http://127.0.0.1:18604",{method:"POST",body:JSON.stringify(batch),signal:AbortSignal.timeout(15000)});
  const blocks=await response.json();
  assert.equal(blocks.length,batch.length);
  blocks.sort((a,b)=>a.id-b.id).forEach(({result},i)=>audit(result,start+i));
}
console.log(JSON.stringify({genesis:prepared.genesis,roster:sha(roster),...counts,lastHash:previous,sha256:digest.digest("hex"),
  signers:Array.from(members,([id,{address,count}])=>({id,address,count})),at:new Date()},null,2));
