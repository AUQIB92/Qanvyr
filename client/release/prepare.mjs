// SPDX-License-Identifier: Apache-2.0
// Build an unsigned v3 request. Supply independently reviewed values in a JSON file.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {Interface,AbiCoder,concat,keccak256,ZeroAddress,getAddress} from 'ethers';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const artifact=read(new URL('./ControlledIssuer.json',import.meta.url));
const iface=new Interface(artifact.contract.abi);
const cfg=read(process.argv[2]);
const addr=x=>getAddress(x).toLowerCase();
const sender=addr(cfg.sender);
const amount=x=>{assert.match(x,/^[0-9]+$/);return BigInt(x);};
assert(amount(cfg.version)>0n && amount(cfg.nonce)>=0n);
const deploy=cfg.method==='deploy';
const to=deploy?null:addr(cfg.controller);
let data;
if(deploy){
  const officers=cfg.officers.map(addr);
  assert.equal(new Set(officers).size,3);
  assert(officers.every(x=>BigInt(x)>65535n));
  assert(BigInt(cfg.documentHash)>0n && amount(cfg.cap)>0n);
  const code='0x'+artifact.contract.evm.bytecode.object;
  assert.equal(keccak256(code),artifact.creationHash);
  data=concat([code,iface.encodeDeploy([officers,cfg.name,cfg.symbol,cfg.documentHash,cfg.cap])]);
}else if(cfg.method==='pause')data=iface.encodeFunctionData('pause');
else if(cfg.method==='cancel')data=iface.encodeFunctionData('cancel',[amount(cfg.id)]);
else{
  const action=['eligibility','issue','resume','replaceOfficer'].indexOf(cfg.action);
  assert(action>=0);
  const values=[action,action===2?ZeroAddress:addr(cfg.target),amount(cfg.value),amount(cfg.expires)];
  assert(values[3]>BigInt(Math.floor(Date.now()/1000)));
  if(cfg.method==='propose')data=iface.encodeFunctionData('propose',values);
  else{
    assert.equal(cfg.method,'approve');
    const maker=addr(cfg.maker);
    assert.notEqual(maker,sender);
    const id=amount(cfg.id);
    const expected=keccak256(AbiCoder.defaultAbiCoder().encode(
      ['uint256','address','uint256','tuple(uint8,address,uint256,address,uint64,uint64)'],
      [73991,to,id,[...values.slice(0,3),maker,values[3],amount(cfg.epoch)]]));
    data=iface.encodeFunctionData('approve',[id,expected]);
  }
}
const tx={chainId:73991,nonce:cfg.nonce,tip:1000000000,fee:3000000000,gas:deploy?6500000:600000,to,value:0,data};
console.log(JSON.stringify({op:'send',sender,version:cfg.version,tx},null,2));
