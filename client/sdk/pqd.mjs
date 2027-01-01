// Read-only example for the existing AssetUnits deployment. No private keys needed.
import fs from 'node:fs/promises';
import {resolve} from 'node:path';
import {AbiCoder,keccak256,toQuantity} from 'ethers';
import {PQProvider,PQContract} from './index.js';

const dir=resolve(process.argv[2]??'runs/v4-ZCH6ZW');
const asset=JSON.parse(await fs.readFile(dir+'/erc20/asset.json','utf8'));
const provider=await PQProvider.fromDirectory(dir,{url:'http://127.0.0.1:18604'});
const token=new PQContract(asset.address,asset.abi,provider);
await provider.checkNetwork();
if(asset.domain!==provider.domain)throw Error('Asset belongs to another chain');
const deployed=await provider.wait(asset.hashes[0]);
if(deployed.status!=='0x1'||deployed.contractAddress?.toLowerCase()!==token.address)throw Error('Deployment mismatch');
const height=await provider.request('eth_blockNumber');
const balances={};
for(const holder of [asset.sender,asset.recipient]){
  try{
    balances[holder]=String(await token.read('balanceOf',[holder],height));
  }catch(error){
    // This fallback is specific to the verified AssetUnits layout in this devnet.
    if(error.rpcCode!==-32602||!error.message.includes('Transaction type EIP1559 is invalid'))throw error;
    const slot=toQuantity(keccak256(AbiCoder.defaultAbiCoder().encode(['address','uint256'],[holder,0])));
    balances[holder]=String(BigInt(await provider.storage(token.address,slot,height)));
    console.warn('Legacy eth_call unavailable. Using AssetUnits balance storage for',holder);
  }
}
console.log({contract:token.address,block:Number(height),balances});
