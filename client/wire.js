import crypto from 'node:crypto';
import {encodeRlp,decodeRlp,keccak256,getBytes,hexlify,concat,toBeHex,isHexString} from 'ethers';

function requireValid(ok,reason='FORMAT'){ if(!ok) throw Error('PQ_'+reason); }
export function account(key){
  const pub=key.type==='public'?key:crypto.createPublicKey(key);
  requireValid(pub.asymmetricKeyType==='ml-dsa-65','SCHEME');
  const spki=hexlify(pub.export({format:'der',type:'spki'}));
  return {sender:'0x'+keccak256(spki).slice(-40),spki};
}
function scalar(value,bytes=32){
  requireValid(typeof value==='bigint'||Number.isSafeInteger(value)||
    (typeof value==='string'&&/^(0x[\da-f]+|\d+)$/i.test(value)));
  const n=BigInt(value);
  requireValid(n>=0n&&n<1n<<BigInt(bytes*8));
  return n===0n?'0x':toBeHex(n);
}
export function transactionBody(tx,maxBytes=150000){
  const {chainId,nonce,tip,fee,gas,to,value,data}=tx;
  requireValid(Object.keys(tx).every(k=>['chainId','nonce','tip','fee','gas','to','value','data'].includes(k)));
  requireValid(scalar(chainId)===toBeHex(73991),'NETWORK');
  requireValid(to===null||isHexString(to,20));
  requireValid(typeof data==='string'&&data.length<=maxBytes*2+2&&isHexString(data,true),'SIZE');
  requireValid(BigInt(tip)<=BigInt(fee));
  return encodeRlp([scalar(chainId),scalar(nonce,8),scalar(tip),scalar(fee),
    scalar(gas,8),to??'0x',scalar(value),data,[]]);
}
function message(domain,sender,payload){
  requireValid(isHexString(domain,32),'NETWORK');
  return getBytes(concat([Buffer.from('BesuLab/PQ/v2'),domain,'0x7100',sender,payload]));
}
export function sign(key,domain,tx){
  const {sender}=account(key),payload=transactionBody(tx);
  const frame=sig=>concat(['0x71',encodeRlp([sender,payload,hexlify(sig)])]);
  requireValid(frame(Buffer.alloc(3309)).length<=300002,'SIZE');
  const raw=frame(crypto.sign(null,message(domain,sender,payload),key));
  verify(raw,domain,account(key));
  return raw;
}
export function verify(raw,domain,binding){
  requireValid(typeof raw==='string'&&raw.length<=300002,'SIZE');
  requireValid(raw.startsWith('0x71'),'TYPE');
  const [sender,payload,sig]=decodeRlp('0x'+raw.slice(4));
  requireValid(isHexString(sender,20)&&isHexString(payload,true)&&isHexString(sig,3309));
  requireValid(concat(['0x71',encodeRlp([sender,payload,sig])])===raw.toLowerCase());
  const values=decodeRlp(payload);
  requireValid(Array.isArray(values)&&values.length===9&&values.slice(0,8).every(x=>typeof x==='string'));
  const [chainId,nonce,tip,fee,gas,to,value,data]=values.map(x=>x==='0x'?0:x);
  requireValid(transactionBody({chainId,nonce,tip,fee,gas,to:to||null,value,data:data||'0x'})===payload);
  const pub=crypto.createPublicKey({key:getBytes(binding.spki),format:'der',type:'spki'});
  const expected=account(pub);
  requireValid(sender===binding.sender&&sender===expected.sender&&expected.spki===binding.spki,'KEY');
  requireValid(crypto.verify(null,message(domain,sender,payload),pub,getBytes(sig)),'SIGNATURE');
  return {sender,hash:keccak256(raw),nonce:String(BigInt(nonce)),to:to||null};
}
export async function rpc(url,method,...params){
  const u=new URL(url);
  requireValid(u.protocol==='http:'&&u.hostname==='127.0.0.1','ENDPOINT');
  const res=await fetch(u,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify({id:1,jsonrpc:'2.0',method,params})});
  const reply=await res.json();
  if(reply.error) throw Object.assign(Error(reply.error.message),{rpcCode:reply.error.code,code:reply.error.code,data:reply.error.data});
  requireValid(res.ok&&reply.id===1&&'result' in reply,'RPC');
  return reply.result;
}
