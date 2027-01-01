import {createWalletClient,createPublicClient,custom} from 'viem';
import {pqBesu} from './viem.js';
import assert from 'node:assert/strict';

export async function workflow(bridge,abi,bytecode,domain,recipient){
  const config={chain:pqBesu,transport:custom(bridge,{retryCount:0})};
  const publicClient=createPublicClient(config);
  const wallet=createWalletClient(config);
  const [account]=await wallet.requestAddresses();
  const hash=await wallet.deployContract({account,abi,bytecode,args:['SDK Test','SDK',domain,1000000n]});
  const receipt=await publicClient.waitForTransactionReceipt({hash,timeout:5000});
  assert.equal(receipt.status,'success');
  assert.equal(receipt.type,'pq');
  assert.equal((await publicClient.getTransaction({hash})).type,'pq');
  const address=receipt.contractAddress;
  async function write(functionName,...args){
    const id=await wallet.writeContract({account,address,abi,functionName,args});
    const r=await publicClient.getTransactionReceipt({hash:id});
    assert.equal(r.status,'success');
    assert.equal(r.type,'pq');
  }
  await write('setEligible',account,true);
  await write('setEligible',recipient,true);
  await write('issue',account,1000000n);
  for(let i=0;i<96;i++)await write('transfer',recipient,1n);
  return address;
}
