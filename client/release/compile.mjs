import {createRequire} from 'node:module';
import fs from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {keccak256} from 'ethers';
const root=resolve(import.meta.dirname,'../../pqc-besu-0.3/token');
const solc=createRequire(root+'/package.json')('solc');
assert.match(solc.version(),/^0\.8\.29\+/);
const sources={};
for(const [name,dir] of [['ControlledIssuer.sol',import.meta.dirname],['AssetUnits.sol',root]])
  sources[name]={content:fs.readFileSync(resolve(dir,name),'utf8')};
const settings={optimizer:{enabled:true,runs:200},evmVersion:'london',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object']}}};
const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,settings}),{import:name=>{
  assert(name.startsWith('@openzeppelin/contracts/')&&!name.includes('..'));
  const content=fs.readFileSync(resolve(root,'node_modules',name),'utf8');
  sources[name]={content};
  return {contents:content};
}}));
for(const e of out.errors??[]){if(e.severity==='error')throw Error(e.formattedMessage);console.warn(e.formattedMessage);}
const contract=out.contracts['ControlledIssuer.sol'].ControlledIssuer;
const artifact={compiler:solc.version(),settings,sources,contract,assetAbi:out.contracts['AssetUnits.sol'].AssetUnits.abi,
  creationHash:keccak256('0x'+contract.evm.bytecode.object)};
fs.writeFileSync(resolve(import.meta.dirname,'ControlledIssuer.json'),JSON.stringify(artifact,null,2));
console.log('ControlledIssuer creation code',artifact.creationHash);
