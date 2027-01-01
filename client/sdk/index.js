// SPDX-License-Identifier: Apache-2.0
import {createPrivateKey,generateKeyPairSync} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {Interface,concat,getAddress,getCreateAddress,isHexString,keccak256} from 'ethers';
import {rpc} from '../wire.js';
import {REGISTRY,OP,slots,signV3,publicKey,deriveAddress} from '../v3/wire.js';

const check=(ok,message)=>{if(!ok)throw new Error(message);};
const address=v=>getAddress(v).toLowerCase();
const quantity=v=>{
  check(typeof v==='string' && /^0x[0-9a-f]+$/i.test(v),'Invalid RPC quantity');
  return BigInt(v);
};
const amount=v=>{
  check(typeof v==='bigint'||Number.isSafeInteger(v)||typeof v==='string'&&/^[0-9]+$/.test(v),'Use bigint or whole base units');
  check(BigInt(v)>=0n,'Negative amount');
  return BigInt(v);
};
const json=async file=>JSON.parse(await readFile(file,'utf8'));

export class PQProvider {
  constructor({domain,url='http://127.0.0.1:18600',timeoutMs=90000,pollMs=1000}){
    check(isHexString(domain,32)&&BigInt(domain)!==0n,'Expected a trusted network domain');
    check(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&Number.isSafeInteger(pollMs)&&pollMs>0,'Invalid polling options');
    this.domain=domain.toLowerCase();
    this.url=url;
    this.timeoutMs=timeoutMs;
    this.pollMs=pollMs;
    Object.freeze(this);
  }
  static async fromDirectory(dir,options={}){
    return new PQProvider({...options,domain:(await json(join(dir,'prepared.json'))).domain});
  }
  request(method,...params){return rpc(this.url,method,...params);}
  async storage(account,slot,block='latest'){
    const word=await this.request('eth_getStorageAt',address(account),slot,block);
    check(isHexString(word,32),'Invalid storage response');
    return word.toLowerCase();
  }
  async checkNetwork(){
    const [chain,domain]=await Promise.all([
      this.request('eth_chainId'),this.storage(REGISTRY,slots.network)
    ]);
    check(quantity(chain)===73991n && domain===this.domain,'Wrong PQC-BESU network');
  }
  async balance(account){
    await this.checkNetwork();
    return quantity(await this.request('eth_getBalance',address(account),'latest'));
  }
  async wait(hash){
    check(isHexString(hash,32),'Invalid transaction hash');
    const deadline=Date.now()+this.timeoutMs;
    do{
      const receipt=await this.request('eth_getTransactionReceipt',hash);
      if(receipt){
        check(receipt.transactionHash===hash && receipt.type==='0x72' &&
          isHexString(receipt.blockHash,32) && quantity(receipt.blockNumber)>0n &&
          ['0x0','0x1'].includes(receipt.status),'Invalid PQ receipt');
        const block=await this.request('eth_getBlockByNumber',receipt.blockNumber,false);
        check(block?.hash===receipt.blockHash && Array.isArray(block.transactions) &&
          block.transactions.includes(hash),'Receipt not in canonical block');
        return receipt;
      }
      await sleep(Math.min(this.pollMs,Math.max(0,deadline-Date.now())));
    }while(Date.now()<deadline);
    throw new Error('Confirmation pending for '+hash);
  }
}

export class PQWallet {
  #key;
  #queue=Promise.resolve();
  #pending=null;
  #floor=0n;

  constructor(key,provider,account){
    check(key.type==='private'&&key.asymmetricKeyType==='ml-dsa-65','Expected ML-DSA-65 private key');
    check(provider instanceof PQProvider,'Expected PQProvider');
    this.#key=key;
    this.provider=provider;
    this.address=address(account??deriveAddress(publicKey(key)));
    Object.freeze(this);
  }
  static async load(file,password,options={}){
    const provider=options.provider??await PQProvider.fromDirectory(dirname(file),options);
    const pem=await readFile(file,'utf8');
    check(pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),'Expected encrypted PKCS#8 PEM');
    return new PQWallet(createPrivateKey({key:pem,passphrase:password}),provider,options.address);
  }
  static async create(file,password,provider){
    check(typeof password==='string'&&password.length>=16,'Use at least 16 characters');
    const key=generateKeyPairSync('ml-dsa-65').privateKey;
    const wallet=new PQWallet(key,provider);
    const pem=key.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:password});
    await writeFile(file,pem,{flag:'wx',mode:0o600});
    return wallet;
  }
  get pendingHash(){return this.#pending?.hash??null;}
  balance(){return this.provider.balance(this.address);}
  async registration(){
    const p=this.provider;
    await p.checkNetwork();
    const block=await p.request('eth_blockNumber');
    quantity(block);
    const [version,commitment]=await Promise.all([slots.version,slots.commitment].map(f=>
      p.storage(REGISTRY,f(this.address),block)));
    return {version:BigInt(version),commitment,active:BigInt(version)>0n&&commitment===keccak256(publicKey(this.#key))};
  }
  #serial(task){
    const result=this.#queue.then(task);
    this.#queue=result.catch(()=>{});
    return result;
  }
  async #finish(){
    const pending=this.#pending;
    check(pending,'No unresolved submission');
    const r=await this.provider.wait(pending.hash);
    check(address(r.from)===this.address && (r.to===null?null:address(r.to))===pending.to,'Unexpected receipt parties');
    this.#pending=null;
    this.#floor=pending.nonce+1n;
    if(r.status==='0x0')throw Object.assign(new Error('Transaction reverted'),{receipt:r});
    if(pending.to===null)check(address(r.contractAddress)===address(getCreateAddress({from:this.address,nonce:pending.nonce})),'Unexpected deployment address');
    return r;
  }
  resume(){
    return this.#serial(async()=>{
      await this.provider.checkNetwork();
      return this.#finish();
    });
  }
  #submit(op,to,data,value,options,next,mode='receipt'){
    const requestedNonce=options.nonce===undefined?null:amount(options.nonce);
    const gas=amount(options.gas??(to===null?5000000:500000));
    const fee=amount(options.fee??3000000000n),tip=amount(options.tip??1n);
    const wei=amount(value);
    const requireCode=options.requireCode===true;
    for(const name of Object.keys(options)){
      check(['gas','fee','tip','requireCode','nonce'].includes(name),'Unsupported transaction option '+name);
    }
    return this.#serial(async()=>{
      check(!this.#pending,'Unresolved submission. Call resume() first');
      const {version,active,commitment}=await this.registration();
      if(op===OP.ENROLL){
        if(mode==='ensure'&&active)return null;
        check(version===0n&&BigInt(commitment)===0n,'Already registered');
      }else check(active,'Key is not active for this account');
      const p=this.provider;
      if(requireCode){
        const code=await p.request('eth_getCode',to,'latest');
        check(isHexString(code,true)&&code!=='0x','No deployed contract at this address');
      }
      const nonce=quantity(await p.request('eth_getTransactionCount',this.address,'pending'));
      check(requestedNonce===null||requestedNonce===nonce,'Explicit nonce does not match pending nonce');
      check(nonce>=this.#floor,'RPC nonce behind confirmed transaction');
      const raw=signV3(this.#key,p.domain,this.address,version,
        {chainId:73991,nonce,gas,fee,tip,to,value:wei,data},{op,newKey:next});
      if(mode==='sign')return raw;
      const hash=keccak256(raw);
      this.#pending={hash,nonce,to};
      try{
        const id=await p.request('eth_sendRawTransaction',raw);
        check(id===hash,'Unexpected submission hash');
        const receipt=await this.#finish();
        return mode==='detailed'?{receipt,raw}:receipt;
      }catch(error){
        throw Object.assign(error,{transactionHash:hash});
      }
    });
  }
  sendTransaction(tx){return this.#transaction(tx,'receipt');}
  sendDetailed(tx){return this.#transaction(tx,'detailed');}
  signTransaction(tx){return this.#transaction(tx,'sign');}
  #transaction({to,data='0x',value=0n,...options},mode){
    check(to!==undefined,'Set to explicitly, using null only for deployment');
    check(isHexString(data,true),'Expected hex data');
    return this.#submit(OP.SEND,to===null?null:address(to),data.toLowerCase(),value,options,undefined,mode);
  }
  ensureEnrolled(options={}){return this.#submit(OP.ENROLL,REGISTRY,'0x',0n,options,undefined,'ensure');}
  enroll(options={}){return this.#submit(OP.ENROLL,REGISTRY,'0x',0n,options);}
  rotate(next,options={}){
    check(next instanceof PQWallet&&next.provider.domain===this.provider.domain,'Expected replacement wallet on this network');
    return this.#submit(OP.ROTATE,REGISTRY,'0x',0n,options,next.#key);
  }
}

export class PQContract {
  constructor(target,abi,runner){
    this.address=address(target);
    this.interface=new Interface(abi);
    this.wallet=runner instanceof PQWallet?runner:null;
    this.provider=this.wallet?.provider??runner;
    check(this.provider instanceof PQProvider,'Expected PQWallet or PQProvider');
  }
  static async deploy(abi,bytecode,args,wallet,options={}){
    check(isHexString(bytecode,true)&&bytecode!=='0x','Expected creation bytecode');
    const data=concat([bytecode,new Interface(abi).encodeDeploy(args)]);
    const receipt=await wallet.sendTransaction({...options,to:null,data});
    const contract=new PQContract(receipt.contractAddress,abi,wallet);
    contract.deploymentReceipt=receipt;
    return contract;
  }
  async read(method,args=[],block='latest'){
    const p=this.provider;
    await p.checkNetwork();
    const data=this.interface.encodeFunctionData(method,args);
    const call={to:this.address,data};
    if(this.wallet)call.from=this.wallet.address;
    const result=await p.request('eth_call',call,block);
    const decoded=this.interface.decodeFunctionResult(method,result);
    return decoded.length===1?decoded[0]:decoded;
  }
  async write(method,args=[],options={}){
    check(this.wallet,'A signing wallet is required');
    const fn=this.interface.getFunction(method,args);
    check(fn&&!fn.constant,'Expected a state-changing ABI method');
    check(fn.payable||amount(options.value??0n)===0n,'Nonpayable method');
    const data=this.interface.encodeFunctionData(fn,args);
    return this.wallet.sendTransaction({...options,to:this.address,data,requireCode:true});
  }
  transfer(to,units,options={}){return this.write('transfer',[address(to),amount(units)],options);}
  balanceOf(holder){return this.read('balanceOf',[address(holder)]);}
}
