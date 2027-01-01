// Test-only RPC. Signed bytes are additionally replayed by the Java execution check.
import {PQProvider} from './index.js';
import {keccak256,getCreateAddress,toBeHex,toQuantity} from 'ethers';
import {slots,verifyV3} from '../v3/wire.js';
export function simulated(domain,keyHash,account){
  const state={domain,chain:'0x12107',version:keyHash?1n:0n,commitment:keyHash??toBeHex(0,32),
    nonce:0n,raw:[],receipts:new Map(),account};
  class Mock extends PQProvider {
    async request(method,...args){
      switch(method){
        case 'eth_chainId':return state.chain;
        case 'eth_blockNumber':return '0x10';
        case 'eth_getCode':return state.code??'0x6000';
        case 'eth_getBalance':return '0x2a';
        case 'eth_getStorageAt':
          if(args[1]===slots.network)return state.domain;
          if(args[1]===slots.version(state.account))return toBeHex(state.version,32);
          if(args[1]===slots.commitment(state.account))return state.commitment;
          break;
        case 'eth_getTransactionCount':return toQuantity(state.nonce);
        case 'eth_sendRawTransaction':{
          const tx=verifyV3(args[0]);
          if(tx.sender!==state.account||tx.network!==state.domain||tx.version!==state.version||BigInt(tx.tx.nonce)!==state.nonce)throw Error('bad submission');
          if(tx.op!==0){
            state.version++;
            state.commitment=keccak256(tx.op===1?tx.current:tx.replacement);
          }
          const to=tx.tx.to;
          state.receipts.set(tx.hash,{from:tx.sender,to,transactionHash:tx.hash,blockNumber:'0x10',
            transactionIndex:'0x0',gasUsed:'0x20000',cumulativeGasUsed:'0x20000',effectiveGasPrice:'0x1',logs:[],blockHash:domain,status:state.status??'0x1',type:'0x72',
            contractAddress:to?null:getCreateAddress({from:tx.sender,nonce:state.nonce})});
          state.nonce++;
          state.raw.push(args[0]);
          return state.badHash?domain:tx.hash;
        }
        case 'eth_getTransactionByHash':{
          const found=state.raw.find(raw=>keccak256(raw)===args[0]);
          if(!found)return null;
          const {tx,sender,hash}=verifyV3(found);
          return {...tx,from:sender,hash,type:'0x72',input:tx.data,gasPrice:tx.fee,chainId:'0x12107',
            maxFeePerGas:tx.fee,maxPriorityFeePerGas:tx.tip,blockHash:domain,blockNumber:'0x10',transactionIndex:'0x0'};
        }
        case 'eth_estimateGas':return '0x5208';
        case 'eth_getTransactionReceipt':return state.delay?null:state.receipts.get(args[0]);
        case 'eth_getBlockByNumber':{
          const hashes=state.missing?[]:[...state.receipts.keys()];
          return {hash:domain,number:'0x10',parentHash:toBeHex(1,32),timestamp:'0x1',difficulty:'0x1',
            gasLimit:'0x1c9c380',gasUsed:'0x20000',extraData:'0x',baseFeePerGas:'0x1',
            transactions:args[1]?await Promise.all(hashes.map(hash=>this.request('eth_getTransactionByHash',hash))):hashes};
        }
        case 'eth_call':if(state.revert)throw state.revert;return toBeHex(99,32);
      }
      throw Error('Unexpected RPC '+method);
    }
  }
  return {state,provider:new Mock({domain,timeoutMs:20,pollMs:2})};
}
