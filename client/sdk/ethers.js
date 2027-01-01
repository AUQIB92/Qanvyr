// SPDX-License-Identifier: Apache-2.0
import {createPrivateKey,generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import {
  AbstractSigner,JsonRpcProvider as BaseProvider,getAddress,getBigInt,
  getNumber,hexlify,resolveAddress,resolveProperties,toQuantity
} from 'ethers';
import {response,pqFormats} from './browser.js';
export {BrowserProvider} from './browser.js';
import {PQProvider,PQWallet} from './index.js';
import {deriveAddress,publicKey,verifyV3} from '../v3/wire.js';

export {Contract,ContractFactory,Interface,formatEther,parseEther,formatUnits,parseUnits} from 'ethers';
function check(value,message){if(!value)throw new Error(message);}
function signedResponse(provider,decoded,receipt={}){
  const {tx,hash,sender}=decoded;
  return response(provider,{...tx,hash,from:sender,maxFeePerGas:tx.fee,maxPriorityFeePerGas:tx.tip,
    gasPrice:receipt.effectiveGasPrice,blockHash:receipt.blockHash,blockNumber:receipt.blockNumber,
    transactionIndex:receipt.transactionIndex});
}

export class JsonRpcProvider extends pqFormats(BaseProvider) {
  constructor(url,options={}){
    const pq=url instanceof PQProvider?url:new PQProvider({...options,url});
    super(pq.url,73991,{staticNetwork:true,cacheTimeout:-1,batchMaxCount:1});
    Object.defineProperty(this,'pq',{value:pq});
  }
  static async fromDirectory(dir,options={}){
    return new JsonRpcProvider(await PQProvider.fromDirectory(dir,options));
  }
  async send(method,params=[]){
    await this.pq.checkNetwork();
    try{return await this.pq.request(method,...params);}
    catch(error){
      if(error.rpcCode!=null && ['eth_call','eth_estimateGas'].includes(method))
        throw this.getRpcError({method,params,id:1,jsonrpc:'2.0'},
          {error:{code:error.rpcCode,message:error.message,data:error.data}});
      throw error;
    }
  }
  async broadcastTransaction(raw){
    const decoded=verifyV3(raw);
    check(decoded.network===this.pq.domain,'Wrong domain');
    const id=await this.send('eth_sendRawTransaction',[raw]);
    check(id===decoded.hash,'Unexpected submission hash');
    return signedResponse(this,decoded);
  }
  async estimateGas(tx){
    // Synthetic eth_estimateGas excludes the 0x72 SEND proof charge.
    return (await super.estimateGas(tx))+47000n;
  }
}

const fields=new Set(['to','from','data','value','nonce','gasLimit','gasPrice','maxFeePerGas',
  'maxPriorityFeePerGas','type','chainId','accessList']);
async function normalize(tx,from){
  const t=await resolveProperties(tx);
  for(const k of Object.keys(t))check(fields.has(k),'Unsupported field '+k);
  if(t.from!=null)check(await resolveAddress(t.from)===from,'Wrong sender');
  if(t.chainId!=null)check(getBigInt(t.chainId)===73991n,'Wrong chain');
  if(t.type!=null)check([0,2,114].includes(getNumber(t.type)),'Unsupported transaction type');
  if(t.accessList!=null)check(Array.isArray(t.accessList)&&!t.accessList.length,'Unsupported access list');
  const data=hexlify(t.data??'0x');
  const to=t.to==null?null:await resolveAddress(t.to);
  check(to!==null||data!=='0x','Missing recipient or creation bytecode');
  check(t.gasPrice==null||(t.maxFeePerGas==null&&t.maxPriorityFeePerGas==null),'Mixed fee fields');
  const fee=getBigInt(t.maxFeePerGas??t.gasPrice??3000000000n);
  const tip=getBigInt(t.maxPriorityFeePerGas??t.gasPrice??(fee===0n?0n:1n));
  return {to,data,value:getBigInt(t.value??0),fee,tip,gas:getBigInt(t.gasLimit??(to?500000:5000000)),
    ...(t.nonce==null?{}:{nonce:getBigInt(t.nonce)})};
}

export class Wallet extends AbstractSigner {
  #key;
  #wallet;
  constructor(key,provider=null,account){
    super(provider);
    check(key?.type==='private'&&key.asymmetricKeyType==='ml-dsa-65','Expected an ML-DSA-65 KeyObject');
    check(!provider||provider instanceof JsonRpcProvider,'Use the PQ JSON-RPC provider');
    this.#key=key;
    Object.defineProperty(this,'address',{value:getAddress(account??deriveAddress(publicKey(key)))});
    if(provider)this.#wallet=new PQWallet(key,provider.pq,this.address);
  }
  static createRandom(provider){return new Wallet(generateKeyPairSync('ml-dsa-65').privateKey,provider);}
  static async fromPem(file,password,provider,account){
    const pem=await readFile(file,'utf8');
    check(pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),'Expected encrypted PKCS#8');
    return new Wallet(createPrivateKey({key:pem,passphrase:password}),provider,account);
  }
  async encrypt(password){
    check(typeof password==='string'&&password.length>=16,'Use at least 16 characters');
    const pem=this.#key.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:password});
    return JSON.stringify({format:'pqc-besu-ml-dsa-65-v1',keyAddress:getAddress(deriveAddress(publicKey(this.#key))),pem});
  }
  static async fromEncryptedJson(json,password,account){
    const data=JSON.parse(json);
    check(data.format==='pqc-besu-ml-dsa-65-v1'&&data.pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),'Expected PQ wallet JSON');
    const key=createPrivateKey({key:data.pem,passphrase:password});
    check(data.keyAddress===getAddress(deriveAddress(publicKey(key))),'Key address mismatch');
    return new Wallet(key,null,account);
  }
  async getAddress(){return this.address;}
  connect(provider){return new Wallet(this.#key,provider,this.address);}
  get pq(){check(this.#wallet,'Connect a PQ provider first');return this.#wallet;}
  enroll(options){return this.pq.enroll(options);}
  ensureEnrolled(options){return this.pq.ensureEnrolled(options);}
  async populateTransaction(tx){
    const t=await normalize(tx,this.address);
    return {from:this.address,to:t.to,data:t.data,value:t.value,type:114,chainId:73991n,
      gasLimit:t.gas,maxFeePerGas:t.fee,maxPriorityFeePerGas:t.tip,
      nonce:getNumber(t.nonce??await this.getNonce('pending'))};
  }
  async signTransaction(tx){return this.pq.signTransaction(await normalize(tx,this.address));}
  async sendTransaction(tx){
    const {receipt,raw}=await this.pq.sendDetailed(await normalize(tx,this.address));
    return signedResponse(this.provider,verifyV3(raw),receipt);
  }
  async signMessage(){throw new Error('Ethereum personal_sign requires a separate PQ message verifier');}
  async signTypedData(){throw new Error('Ethereum typed-data signatures are not supported');}
}

// An in-process EIP-1193 subset for a trusted Node application, never an HTTP signing endpoint.
const reads=new Set(['eth_chainId','net_version','eth_blockNumber','eth_getBalance','eth_call','eth_getCode',
  'eth_getStorageAt','eth_getTransactionCount','eth_getTransactionByHash','eth_getTransactionReceipt',
  'eth_getBlockByNumber','eth_getBlockByHash','eth_getLogs','eth_gasPrice','eth_feeHistory','eth_maxPriorityFeePerGas']);
export function eip1193(wallet,{approve}={}){
  const provider=wallet.provider;
  check(provider instanceof JsonRpcProvider,'Connect a PQ wallet first');
  const events=new EventEmitter();
  events.request=async({method,params=[]})=>{
    check(Array.isArray(params),'Expected positional params');
    if(method==='eth_accounts'||method==='eth_requestAccounts')return [wallet.address];
    if(reads.has(method))return provider.send(method,params);
    if(method==='eth_estimateGas')return toQuantity(getBigInt(await provider.send(method,params))+47000n);
    if(method!=='eth_sendTransaction')throw Object.assign(Error('Unsupported RPC method'),{code:4200});
    check(params.length===1&&params[0]?.from!=null,'Expected a single transaction with from');
    const {gas,input,...request}=params[0];
    if(gas!=null){check(request.gasLimit==null,'Conflicting gas fields');request.gasLimit=gas;}
    if(input!=null){check(request.data==null||request.data===input,'Conflicting calldata');request.data=input;}
    const normalized=Object.freeze(await normalize(request,wallet.address));
    const intent=Object.freeze({...normalized,from:wallet.address,domain:provider.pq.domain,chainId:73991n});
    if(typeof approve!=='function'||await approve(intent)!==true)
      throw Object.assign(Error('Transaction not approved'),{code:4001});
    return (await wallet.pq.sendTransaction(normalized)).transactionHash;
  };
  return events;
}
