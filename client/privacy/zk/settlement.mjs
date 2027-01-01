// SPDX-License-Identifier: Apache-2.0
import {rpc} from '../../wire.js';
import {OP,REGISTRY,slots,verifyV3} from '../wire.mjs';
import {slot,header} from '../channel.mjs';

function requireMatch(ok){
  if(!ok)throw Error('ZK channel, receipt or finalized state mismatch');
}

// Resolve every read against the same block and check canonicality after reading.
export async function head(s,url,number='latest',call=(method,...args)=>rpc(url,method,...args)){
  requireMatch(BigInt(await call('eth_chainId'))===73991n);
  const block=await call('eth_getBlockByNumber',number,false);
  requireMatch(block?.hash && (number==='latest'||block.number===number));
  const read=k=>call('eth_getStorageAt',REGISTRY,k,block.number);
  const [network,image,root,seq,record,key0,key1]=await Promise.all([
    read(slots.network),...['image','root','seq','record','key0','key1'].map(k=>read(slot(s.id,k)))
  ]);
  requireMatch(network===s.network&&image===s.image&&BigInt(image)>0n&&BigInt(root)>0n);
  requireMatch(BigInt(key0)===0n&&BigInt(key1)===0n);
  requireMatch((await call('eth_getBlockByNumber',block.number,false))?.hash===block.hash);
  return {root,seq:BigInt(seq).toString(),record,block};
}


// A block can contain several consecutive transfers for this channel. The
// registry exposes only its final root. Bind every intermediate root to an
// included signed transaction, then check the last transition in each block.
export async function confirmSequence(s,previous,steps,url,call=(method,...args)=>rpc(url,method,...args)){
  requireMatch(Array.isArray(steps)&&steps.length>0);
  let seq=BigInt(s.seq),active,position=-1,last;
  const endOfBlock=()=>requireMatch(active.root===previous&&BigInt(active.seq)===seq&&active.record===last);
  for(const {raw,next} of steps){
    const signed=verifyV3(raw);
    requireMatch(signed.op===OP.ZK&&signed.network===s.network);
    const receipt=await call('eth_getTransactionReceipt',signed.hash);
    requireMatch(receipt?.status==='0x1'&&receipt.transactionHash===signed.hash);
    requireMatch(/^0x[0-9a-f]+$/.test(receipt.blockNumber));
    if(active?.block.number!==receipt.blockNumber){
      if(active){
        endOfBlock();
        requireMatch(BigInt(receipt.blockNumber)>BigInt(active.block.number));
      }
      active=await head(s,url,receipt.blockNumber,call);
      position=-1;
    }
    const index=active.block.transactions.indexOf(signed.hash);
    requireMatch(active.block.hash===receipt.blockHash&&index>position);
    position=index;
    last='0x'+signed.tx.data.slice(194,258);
    seq+=1n;
    requireMatch(signed.tx.data.startsWith(header(s,previous,next,last,seq)));
    previous=next;
  }
  endOfBlock();
  const current=await head(s,url,'latest',call);
  requireMatch(current.root===previous&&BigInt(current.seq)===seq&&current.record===last);
  requireMatch((await call('eth_getBlockByNumber',active.block.number,false))?.hash===active.block.hash);
  return active.block.hash;
}

export async function confirm(s,previous,next,raw,url,call){
  return confirmSequence(s,previous,[{raw,next}],url,call);
}
