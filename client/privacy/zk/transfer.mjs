// SPDX-License-Identifier: Apache-2.0
import {createHash,randomBytes} from 'node:crypto';
import {proveLocal,imageId} from './prover.mjs';
import {authorize,check,directory,pack,unpack,signIntent,unlock} from './wallet.mjs';
import {head,confirmSequence} from './settlement.mjs';
import {readFileSync} from 'node:fs';
import {publish} from './storage.mjs';
import {REGISTRY,publicKey} from '../../v3/wire.js';

process.umask(0o077);
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const save=publish;
const hex=b=>'0x'+b.toString('hex');
function word(s){
  check(typeof s==='string'&&/^0x[0-9a-f]{64}$/.test(s)&&BigInt(s)!==0n);
  return Buffer.from(s.slice(2),'hex');
}
function u64(n){
  check(typeof n==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(n)&&BigInt(n)<1n<<64n);
  const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));return b;
}
function hash(tag,...parts){
  const h=createHash('sha256').update('PQZ1/'+tag);
  for(const b of parts)h.update(b);
  return h.digest();
}
const domain=s=>Buffer.concat([word(s.network),word(s.id)]);
const opening=r=>Buffer.concat([word(r.owner),u64(r.balance),word(r.salt)]);
function leaf(s,i){
  const r=s.rows[i];
  return typeof r==='string'?word(r):hash('leaf',domain(s),Buffer.from([i]),opening(r));
}
function ledger(s){
  check(s.rows.length===16);
  return Buffer.concat(s.rows.map((_,i)=>leaf(s,i)));
}
const root=s=>hash('state',domain(s),u64(s.seq),ledger(s));
const [cmd,...a]=process.argv.slice(2);
if(cmd==='owner'){
  const [network,id,file]=a,secret=randomBytes(32), c={network,id};
  const owner=hex(hash('owner',domain(c),secret));
  save(file,pack(c,'secret',hex(secret),process.env.PQ_ZK_VIEW));
  secret.fill(0);
  console.log(owner);
}else if(cmd==='image'){
  const image=imageId();word(image);console.log(image);
}else{
  const c=directory();
  const coordinator=()=>{
    const key=unlock(process.env.PQ_ZK_KEY);
    check(publicKey(key)===c.coordinator);
    return key;
  };
  const stateOf=(file,key)=>{
    const s=unpack(c,'state',read(file),key);
    check(s.id===c.id&&s.network===c.network&&s.image===c.image);
    check(s.rows.length===16&&s.rows.every((r,i)=>r.owner===c.members[i].owner));
    return s;
  };
  const current=async s=>{
    const h=await head(c,process.env.PQ_ZK_RPC);
    check(h.root===hex(root(s))&&h.seq===s.seq);
    return h.root;
  };
  if(cmd==='init'){
    const [alloc,state,channels]=a, balances=read(alloc);
    const {network,id,image}=c;
    check(Array.isArray(balances)&&balances.length===16);
    const s={network,id,image,seq:'0',rows:c.members.map(({owner},i)=>({owner,balance:balances[i],salt:hex(randomBytes(32))}))};
    const channel={network,id,mode:'zk-v1',image,root:hex(root(s))};
    save(state,pack(c,'state',s,c.coordinator));save(channels,[channel]);
  }else if(cmd==='head'){
    const {root,seq,block}=await head(c,process.env.PQ_ZK_RPC);
    console.log(JSON.stringify({root,seq,block:block.hash}));
  }else if(cmd==='authorize'||cmd==='consent'){
    const [file,out]=a,input=read(file),consent=cmd==='consent';
    const intent=consent?input.intent:input;
    const previous=(await head(c,process.env.PQ_ZK_RPC)).root;
    check(intent.previous===previous);
    const signed=signIntent(c,intent,unlock(process.env.PQ_ZK_KEY,'ml-dsa-65'),consent);
    if(consent){
      const approved={intent,signature:input.signature,consent:signed.signature};
      authorize(c,approved,previous);
      save(out,approved);
    }else save(out,signed);
  }else if(cmd==='scope'){
    const [state,intent,file]=a,s=stateOf(state,coordinator());
    const {from,to}=authorize(c,read(intent),await current(s));
    const rows=s.rows.map((r,i)=>i===from||i===to?r:hex(leaf(s,i)));
    save(file,pack(c,'scope',{...s,rows},c.members[from].view));
  }else if(cmd==='prove'){
    const [state,secretPath,intent,next,request,disclosure]=a;
    const key=unlock(process.env.PQ_ZK_KEY),s=unpack(c,'scope',read(state),key);
    check(s.id===c.id&&s.network===c.network&&s.image===c.image);
    const {from,to,amount,sender,version,nonce}=authorize(c,read(intent),await current(s));
    check(publicKey(key)===c.members[from].view);
    check(s.rows.every((r,i)=>i===from||i===to?r.owner===c.members[i].owner:typeof r==='string'));
    const d=domain(s),old=root(s),before=Buffer.concat([ledger(s),opening(s.rows[from]),opening(s.rows[to])]);
    const secret=word(unpack(c,'secret',read(secretPath),key));
    check(hex(hash('owner',d,secret))===s.rows[from].owner);
    const seq=(BigInt(s.seq)+1n).toString(), seed=randomBytes(32);
    const args=Buffer.concat([d,u64(seq),Buffer.from([from,to,0,0]),u64(amount)]);
    check(BigInt(amount)>0n&&BigInt(amount)<=BigInt(s.rows[from].balance));
    const record=hash('receipt',args,seed,old);
    s.seq=seq;
    for(const i of [from,to]){
      const r=s.rows[i];
      r.balance=(BigInt(r.balance)+(i===from?-1n:1n)*BigInt(amount)).toString();
      r.salt=hex(hash('salt',seed,record,Buffer.from([i])));
    }
    const header=Buffer.concat([word(s.image),d,old,root(s),record,u64(seq)]);
    const witness=Buffer.concat([args,secret,seed,before]);
    let result;
    try{result=proveLocal(witness,c.image);}finally{witness.fill(0);secret.fill(0);}
    check(result.length>200&&result.length<=1048640&&result.subarray(0,200).equals(header));
    save(next,pack(c,'candidate',s,c.coordinator));
    const receipt={args:hex(args),seed:hex(seed),previous:hex(old),record:hex(record)};
    save(disclosure,[from,to].map(i=>pack(c,'receipt',receipt,c.members[i].view)));
    save(request,{op:'zkState',sender,version,tx:{chainId:73991,nonce,tip:1000000000,fee:3000000000,
      gas:24000000,to:REGISTRY,value:0,data:hex(result.subarray(64))}});
  }else if(cmd==='merge'||cmd==='recover'){
    const [state,partialOrList,rawOrOut]=a,key=coordinator(),initial=stateOf(state,key);
    const files=cmd==='merge'?[{partial:partialOrList,raw:rawOrOut}]:read(partialOrList);
    check(Array.isArray(files)&&files.length>0&&files.length<=64);
    const steps=[];
    let s=initial;
    for(const {partial,raw} of files){
      const t=unpack(c,'candidate',read(partial),key);
      check(s.network===t.network&&s.id===t.id&&s.image===t.image&&BigInt(t.seq)===BigInt(s.seq)+1n);
      check(t.rows.length===16&&t.rows.filter(r=>typeof r!=='string').length===2);
      const rows=s.rows.map((r,i)=>{
        if(typeof t.rows[i]==='string'){check(t.rows[i]===hex(leaf(s,i)));return r;}
        const {owner,balance,salt}=t.rows[i];check(owner===r.owner);
        return {owner,balance,salt};
      });
      const merged={...s,seq:t.seq,rows};
      steps.push({raw:readFileSync(raw,'utf8').trim(),next:hex(root(merged))});
      s=merged;
    }
    const block=await confirmSequence(initial,hex(root(initial)),steps,process.env.PQ_ZK_RPC);
    save(cmd==='merge'?a[3]:rawOrOut,pack(c,'state',s,c.coordinator));
    console.log('Confirmed ZK snapshot',s.seq,block);
  }else throw Error('Unknown ZK command');
}
