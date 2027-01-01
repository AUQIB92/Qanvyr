// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {Interface,getCreateAddress,keccak256,concat,AbiCoder} from 'ethers';
const root=resolve(import.meta.dirname,'../../pqc-besu-0.3/token');
const solc=createRequire(root+'/package.json')('solc');
assert.match(solc.version(),/^0\.8\.29\+/);
const source=fs.readFileSync(root+'/AssetUnits.sol','utf8');
const input={language:'Solidity',sources:{'AssetUnits.sol':{content:source}},settings:{
  optimizer:{enabled:true,runs:200},evmVersion:'london',
  outputSelection:{'*':{'*':['abi','storageLayout','evm.bytecode.object','evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences']}}}};
const output=JSON.parse(solc.compile(JSON.stringify(input),{import:name=>{
  assert(name.startsWith('@openzeppelin/contracts/')&&!name.includes('..'));
  return {contents:fs.readFileSync(root+'/node_modules/'+name,'utf8')};
}}));
for(const e of output.errors??[])if(e.severity==='error')throw Error(e.formattedMessage);
const {abi,evm}=output.contracts['AssetUnits.sol'].AssetUnits;
const iface=new Interface(abi);

const slot=output.contracts['AssetUnits.sol'].AssetUnits.storageLayout.storage.find(s=>s.label==='_balances').slot;
export const codeHash=keccak256('0x'+evm.bytecode.object);
export function token(sender,recipient){
  const address=getCreateAddress({from:sender,nonce:0}).toLowerCase();
  const balanceSlot=keccak256(AbiCoder.defaultAbiCoder().encode(['address','uint256'],[recipient,slot]));
  const digest=keccak256(Buffer.from(source));
  const setup=[concat(['0x'+evm.bytecode.object,iface.encodeDeploy(['Benchmark','BEN',digest,1000000n])]),
    iface.encodeFunctionData('setEligible',[sender,true]),iface.encodeFunctionData('setEligible',[recipient,true]),
    iface.encodeFunctionData('issue',[sender,1000000n])];
  const transfer=iface.encodeFunctionData('transfer',[recipient,1n]);
  return {address,balanceSlot,call:nonce=>({to:nonce===0?null:address,value:0,data:setup[nonce]??transfer})};
}

// One shared contract and a separate issuer for multi-sender runs.
export function sharedToken(issuer,recipient,holders){
  const t=token(issuer,recipient);
  const setup=[t.call(0),t.call(2)];
  for(const holder of holders){
    for(const [method,arg] of [['setEligible',true],['issue',BigInt(Math.floor(1000000/holders.length))]]){
      setup.push({to:t.address,value:0,data:iface.encodeFunctionData(method,[holder,arg])});
    }
  }
  return {...t,setup,transfer:t.call(4)};
}

export const creationArtifact={abi,bytecode:'0x'+evm.bytecode.object};
