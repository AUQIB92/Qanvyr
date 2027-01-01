// SPDX-License-Identifier: Apache-2.0
// No key handling or Node transport in the browser entry point.
import {BrowserProvider as BaseBrowserProvider,Block,TransactionResponse,getAddress,getNumber,getBigInt,isHexString} from 'ethers';
function check(value,message){if(!value)throw new Error(message);}
export function response(provider,t){
  check(isHexString(t.hash,32),'Missing transaction hash');
  return new TransactionResponse({
    hash:t.hash,blockHash:t.blockHash??null,blockNumber:t.blockNumber==null?null:getNumber(t.blockNumber),
    index:t.transactionIndex==null?null:getNumber(t.transactionIndex),
    type:114,chainId:73991n,signature:null,from:getAddress(t.from),to:t.to?getAddress(t.to):null,
    data:t.input??t.data??'0x',nonce:getNumber(t.nonce),gasLimit:getBigInt(t.gas),
    value:getBigInt(t.value),gasPrice:getBigInt(t.gasPrice??t.maxFeePerGas),
    maxFeePerGas:getBigInt(t.maxFeePerGas??t.gasPrice),maxPriorityFeePerGas:getBigInt(t.maxPriorityFeePerGas??0),
    accessList:[]
  },provider);
}

export const pqFormats=Base=>class extends Base {
  _wrapTransactionResponse(tx,network){
    if(getNumber(tx.type??0)!==114)return super._wrapTransactionResponse(tx,network);
    check(network.chainId===73991n,'Wrong chain');
    if(tx.chainId!=null)check(getBigInt(tx.chainId)===network.chainId,'Wrong chain');
    if(tx.pqNetwork!=null && this.pq)check(tx.pqNetwork===this.pq.domain,'Wrong domain');
    return response(this,tx);
  }
  _wrapBlock(raw,network){
    if(!raw.transactions.some(tx=>typeof tx!=='string'&&getNumber(tx.type??0)===114))
      return super._wrapBlock(raw,network);
    // Let ethers format the header and handle PQ transactions separately from ECDSA parsing.
    const header=super._wrapBlock({...raw,transactions:[]},network);
    const transactions=raw.transactions.map(tx=>typeof tx==='string'?tx:this._wrapTransactionResponse(tx,network));
    return new Block({...header,transactions},this);
  }
};
export class BrowserProvider extends pqFormats(BaseBrowserProvider) {}
