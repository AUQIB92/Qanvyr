// Read-only verification of the existing PQD deployment. No signer or submission RPC.
import fs from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {AbiCoder,Interface,keccak256,toQuantity} from 'ethers';
import {rpc} from '../wire.js';

export async function verifyBalances(dir){
  const read=f=>JSON.parse(fs.readFileSync(resolve(dir,'erc20',f),'utf8'));
  const {abi,address,sender,recipient,hashes}=read('asset.json');
  const last=read('receipt-5.json');
  assert.equal(last.transactionHash,hashes[4]);
  assert.equal(last.status,'0x1');
  assert.equal(last.to.toLowerCase(),address);
  const height=last.blockNumber;
  const iface=new Interface(abi);
  const coder=AbiCoder.defaultAbiCoder();
  // AssetUnits inherits OZ ERC20: _balances mapping at 0, _totalSupply at 2.
  const balanceSlot=holder=>toQuantity(keccak256(coder.encode(['address','uint256'],[holder,0])));
  const slots=['0x2',balanceSlot(sender),balanceSlot(recipient)];
  const report=await Promise.all([0,1,2,3,4].map(async i=>{
    const call=(method,...args)=>rpc('http://127.0.0.1:'+(18600+i),method,...args);
    const block=await call('eth_getBlockByNumber',height,false);
    assert.equal(block?.hash,last.blockHash,'Wrong chain or missing transfer block on node '+i);
    assert(block.transactions.includes(last.transactionHash));
    const balances=await Promise.all(slots.map(async slot=>BigInt(await call('eth_getStorageAt',address,slot,height))));
    assert.deepEqual(balances,[1000000n,999900n,100n]);
    let method='storage + eth_call';
    try{
      for(const [index,holder] of [null,sender,recipient].entries()){
        const name=holder?'balanceOf':'totalSupply';
        const data=iface.encodeFunctionData(name,holder?[holder]:[]);
        const result=await call('eth_call',{from:sender,to:address,data},height);
        assert.equal(iface.decodeFunctionResult(name,result)[0],balances[index]);
      }
    }catch(e){
      if(e.rpcCode!==-32602||!e.message.includes('Transaction type EIP1559 is invalid'))throw e;
      method='storage only (legacy eth_call error)';
      if(process.argv.includes('--require-call'))throw e;
    }
    return {node:i,blockHash:block.hash,stateRoot:block.stateRoot,balances:balances.map(String),method};
  }));
  assert.equal(new Set(report.map(x=>x.stateRoot)).size,1);
  fs.writeFileSync(resolve(dir,'erc20/confirmed.json'),JSON.stringify({address,hashes,report},null,2));
  for(const row of report)console.log('Node',row.node,row.method);
  console.log('All five nodes agree at block',Number(height),'PQD supply 1000000, issuer 999900, recipient 100.');
}
if(process.argv[1]===import.meta.filename)await verifyBalances(resolve(import.meta.dirname,'../runs/v4-ZCH6ZW'));
