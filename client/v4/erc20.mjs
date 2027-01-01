// One resumable AssetUnits deployment on the existing private chain.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {Interface, getCreateAddress, keccak256, ZeroAddress, concat} from 'ethers';
import {REGISTRY,slots,signV3,verifyV3,deriveAddress,publicKey} from '../v3/wire.js';
import {rpc} from '../wire.js';
process.umask(0o077);
const root=resolve(import.meta.dirname,'../../pqc-besu-0.3/token');
const solc=createRequire(root+'/package.json')('solc');
assert.match(solc.version(),/^0\.8\.29\+/);
const source=fs.readFileSync(root+'/AssetUnits.sol','utf8');
const input={language:'Solidity',sources:{'AssetUnits.sol':{content:source}},settings:{
  optimizer:{enabled:true,runs:200},evmVersion:'london',
  outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences']}}}};
const output=JSON.parse(solc.compile(JSON.stringify(input),{import:name=>{
  assert(name.startsWith('@openzeppelin/contracts/')&&!name.includes('..'));
  return {contents:fs.readFileSync(root+'/node_modules/'+name,'utf8')};
}}));
for(const e of output.errors??[])if(e.severity==='error')throw Error(e.formattedMessage);
const {abi,evm}=output.contracts['AssetUnits.sol'].AssetUnits;
const iface=new Interface(abi);
process.chdir(resolve(import.meta.dirname,'../runs/v4-ZCH6ZW'));
const read=f=>fs.readFileSync(f,'utf8').trim();
const {domain,sender}=JSON.parse(read('prepared.json'));
const prior=verifyV3(read('one-eth.raw'));
assert.equal(prior.hash,'0x3bb98dcbf247d86abc3fff19a5fb3aa382f267eaa928a0db040ffcd51b72845d');
assert.equal(prior.network,domain);
assert.equal(prior.sender,sender);
const recipient=prior.tx.to;
const address=getCreateAddress({from:sender,nonce:1}).toLowerCase();
const digest=keccak256(Buffer.from(source));
const deploy=concat(['0x'+evm.bytecode.object,iface.encodeDeploy(['PQC Besu Demo','PQD',digest,1000000n])]);
const calls=[
  ['deploy',deploy],['authorize issuer',iface.encodeFunctionData('setEligible',[sender,true])],
  ['authorize recipient',iface.encodeFunctionData('setEligible',[recipient,true])],
  ['issue',iface.encodeFunctionData('issue',[sender,1000000n])],
  ['transfer',iface.encodeFunctionData('transfer',[recipient,100n])]];
fs.mkdirSync('erc20',{recursive:true});
const file='erc20/signed.json';
if(!fs.existsSync(file)){
  const key=crypto.createPrivateKey({key:read('operator.pem'),passphrase:read('operator.pass')});
  assert.equal(deriveAddress(publicKey(key)),sender);
  const signed=calls.map(([,data],i)=>signV3(key,domain,sender,1n,{chainId:73991,nonce:i+1,tip:1,fee:3000000000,gas:i?400000:4000000,to:i?address:null,value:0,data}));
  fs.writeFileSync(file,JSON.stringify(signed),{flag:'wx'});
}
const signed=JSON.parse(read(file));
assert.equal(signed.length,calls.length);
const hashes=signed.map((raw,i)=>{
  const v=verifyV3(raw),t=v.tx;
  assert(v.sender===sender&&v.network===domain&&v.version===1n&&v.op===0);
  assert(t.to===(i?address:null)&&Number(t.nonce)===i+1&&t.data===calls[i][1]&&BigInt(t.value)===0n);
  assert(Number(t.gas)===(i?400000:4000000)&&Number(t.fee)===3000000000&&Number(t.tip)===1);
  return v.hash;
});
fs.writeFileSync('erc20/asset.json',JSON.stringify({abi,address,recipient,sender,domain,digest,hashes,compiler:solc.version()},null,2));
console.log('Prepared five signed PQ transactions. Expected PQD address',address);
const node=(i,m,...args)=>rpc('http://127.0.0.1:'+(18600+i),m,...args);
const call=(...args)=>node(0,...args);
async function waitFor(fn){
  for(let n=0;n<90;n++){const r=await fn();if(r)return r;await sleep(1000);}
  throw Error('Confirmation pending. Rerun this same command.');
}
const receipt=h=>call('eth_getTransactionReceipt',h);
assert.equal(Number(await call('eth_chainId')),73991);
assert.equal(await call('eth_getStorageAt',REGISTRY,slots.network,'latest'),domain);
assert.equal((await receipt(prior.hash))?.blockHash,'0x1fd68a0803cbbb674c9ccf9c861cddad54589b87b6d3066eea297550412d75a8');
const receipts=[];
for(const [i,h] of hashes.entries()){
  if(!await receipt(h)&&!await call('eth_getTransactionByHash',h)){
    assert.equal(Number(await call('eth_getTransactionCount',sender,'pending')),i+1,'Unexpected nonce. Stopping without signing replacements.');
    if(!i)assert.equal(await call('eth_getCode',address,'latest'),'0x');
    assert.equal(await call('eth_sendRawTransaction',signed[i]),h);
  }
  const r=await waitFor(()=>receipt(h));
  fs.writeFileSync('erc20/receipt-'+(i+1)+'.json',JSON.stringify(r,null,2));
  assert.equal(r.status,'0x1',calls[i][0]+' reverted');
  assert.equal(r.transactionHash,h);
  assert.equal(r.from.toLowerCase(),sender);
  assert.equal(r.type,'0x72');
  if(!i){
    assert.equal(r.contractAddress.toLowerCase(),address);
    const code=(await call('eth_getCode',address,r.blockNumber)).slice(2).toLowerCase();
    const runtime=evm.deployedBytecode;
    const mask=s=>{
      for(const ref of Object.values(runtime.immutableReferences).flat())
        s=s.slice(0,2*ref.start)+'0'.repeat(2*ref.length)+s.slice(2*(ref.start+ref.length));
      return s;
    };
    assert.equal(mask(code),mask(runtime.object));
  }else{
    assert.equal(r.to.toLowerCase(),address);
    const name=i<3?'Eligibility':'Transfer';
    const log=r.logs.find(l=>l.address.toLowerCase()===address&&l.topics[0]===iface.getEvent(name).topicHash);
    assert(log,'Missing '+name);
    const args=iface.parseLog(log).args;
    if(i<3){assert.equal(args[0].toLowerCase(),i===1?sender:recipient);assert.equal(args[1],true);}
    else{
      assert.equal(args[0].toLowerCase(),i===3?ZeroAddress:sender);
      assert.equal(args[1].toLowerCase(),i===3?sender:recipient);
      assert.equal(args[2],i===3?1000000n:100n);
    }
  }
  receipts.push(r);
  console.log(calls[i][0],'confirmed at block',Number(r.blockNumber),h);
}
const last=receipts.at(-1);
console.log('Transfer confirmed. Checking all five nodes.');
const report=await Promise.all([0,1,2,3,4].map(async i=>{
  const r=await waitFor(()=>node(i,'eth_getTransactionReceipt',last.transactionHash));
  assert.equal(r.blockHash,last.blockHash);
  return r;
}));
const {verifyBalances}=await import('./verify-erc20.mjs');
await verifyBalances(process.cwd());
