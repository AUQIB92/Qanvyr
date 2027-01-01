import {runtime,creation} from './probe.js';
import fs from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {resolve} from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {Wallet,hexlify,encodeRlp,decodeRlp,keccak256,toQuantity,getCreateAddress} from 'ethers';
import {account,rpc,sign} from './wire.js';
import {preflight} from './loopback.js';
import {compileV3,toolchain} from './v3/build.js';
import {REGISTRY,OP,bootstrap,deriveAddress,publicKey,genesisRegistry,signV3,slots} from './v3/wire.js';

process.umask(0o077);
if(process.env.PQ_PROFILE && process.env.PQ_PROFILE!=="lab-hybrid")
  throw Error("Strict transport unavailable: this launcher uses hybrid TLS and classical RLPx");
const pq=process.argv.includes('--pq');
const v4=process.argv.includes('--v4');
const v3=v4||process.argv.includes('--v3');
import {buildPQ,provision} from './v4/profile.js';
if(pq&&v3)throw Error('Choose v2 or v3, not both');
const releaseFull=process.argv.includes('--release-lab');
const releaseSmoke=process.argv.includes('--release-smoke');
const localRelease=releaseSmoke||releaseFull;
if(releaseFull&&releaseSmoke)throw Error('Choose --release-smoke or --release-lab');
const offline=process.argv.includes('--offline');
if(offline&&!pq)throw Error('--offline requires --pq');
if(process.argv.slice(2).some(x=>!['--pq','--v3','--v4','--prepare','--release-smoke','--release-lab','--offline'].includes(x)))throw Error('Expected --pq or --v3, --release-smoke or --release-lab, and/or --offline');
const prepare=process.argv.includes('--prepare');
if(prepare&&!v4)throw Error('--prepare requires --v4');
// Separate disposable qualification sockets from the persistent prepared network.
const separate=process.argv.includes('--v4') && !prepare && process.env.PQ_ISOLATED_PORTS==='1';
const rpcBase=separate?19600:18600, peerBase=separate?32600:31600;
if(!offline&&!prepare)await preflight([rpcBase,peerBase].flatMap(base=>Array.from({length:5},(_,i)=>base+i)));
const pin='fd5c6b04693880e79d4331ec2adc9e338b3d41fb';
const target=Number(process.env.REPLAY_HEIGHT??10000);
assert.ok(Number.isSafeInteger(target)&&target>=5);
if(releaseSmoke&&!offline) assert.ok(target<10000,'Unverified release smoke cannot qualify a full gate');
const source=resolve(localRelease?'toolchain/source':'upstream');
const dist=resolve(localRelease?'toolchain/besu':source+'/build/install/besu');
const git=(...args)=>execFileSync('git',['-C',source,...args],{encoding:'utf8'}).trim();
if(!localRelease){
  assert.equal(git('rev-parse','HEAD'),pin);
  assert.equal(git('status','--porcelain'),'');
  assert.equal(git('rev-parse','refs/tags/26.12.1^{commit}'),pin);
}
const stock=dist+'/bin/besu';
const version=execFileSync(stock,['--version'],{encoding:'utf8'});
assert.match(version,/26\.12\.1/);
const provenance=localRelease?'local release and source archive; provenance not independently verified':'pinned clean source checkout';
fs.mkdirSync('runs',{recursive:true});
const dir=fs.mkdtempSync(resolve('runs',v4?'v4-':v3?'v3-':pq?'pq-':'stock-'));
console.log('Private lab directory',dir);
const save=(name,value)=>fs.writeFileSync(dir+'/'+name,JSON.stringify(value,null,2));
const read=name=>fs.readFileSync(dir+'/'+name,'utf8').trim();
const domain=hexlify(crypto.randomBytes(32));
const newKey=()=>crypto.generateKeyPairSync('ml-dsa-65').privateKey;
const key=(pq||v3)?newKey():Wallet.createRandom();
const replacement=v3?newKey():null, enrollee=v3?newKey():null;
const entry=v3?bootstrap(domain,key):null;
const sender=v3?entry.address:pq?account(key).sender:key.address.toLowerCase();
const other=v3?deriveAddress(publicKey(enrollee)):null;
const scale=v4&&!prepare&&!offline&&process.env.PQ_SCALE_TEST==='1';
const senders=Number(process.env.PQ_SCALE_SENDERS??10);
const seconds=Number(process.env.PQ_SCALE_SECONDS??60);
if(scale){
  assert([1,10,100].includes(senders));
  assert(Number.isInteger(seconds)&&seconds>=1&&seconds<=3600);
  assert(process.env.PQ_RELAY_TEST!=='1');
}
const accounts=Array.from({length:scale?senders+1:0},()=>{
  const key=newKey();
  return {key,entry:bootstrap(domain,key)};
});
const scaleFunds=Object.fromEntries(accounts.map(a=>[a.entry.address,{balance:'0x1000000000000000000'}]));
let binary=stock;
if(pq){
  // Compile only the seven overlay classes and the verifier against the source build.
  const lab=resolve('../pqc-besu-0.3'),work=dir+'/work';
  fs.mkdirSync(work+'/classes',{recursive:true});
  execFileSync('python3',[lab+'/patch.py'],{cwd:work,env:{...process.env,SRC:source,PYTHONOPTIMIZE:''}});
  assert.ok(fs.readFileSync(dir+'/besu.patch').equals(fs.readFileSync(lab+'/besu.patch')),'patch drift');
  const row='0,'+sender+','+account(key).spki.slice(2);
  fs.writeFileSync(work+'/Registry.java','package org.hyperledger.besu.ethereum.core.encoding; class Registry {static final String NET="'+domain.slice(2)+'"; static final String[] ROWS={"'+row+'"};}');
  execFileSync(process.env.JAVA_HOME+'/bin/javac',['-proc:none','-cp',dist+'/lib/*','-d','classes',lab+'/NativePQ.java',...fs.readdirSync(work).filter(f=>f.endsWith('.java'))],{cwd:work,stdio:'inherit'});
  // Exercise the real patched Java codec and BC verifier against independent Node signatures.
  const tx={chainId:73991,nonce:0,tip:1,fee:2000000000,gas:400000,to:sender,value:0,data:'0x'};
  const raw=sign(key,domain,tx);
  const [from,body,sig]=decodeRlp('0x'+raw.slice(4));
  const frame=(f,b,p)=>'0x71'+encodeRlp([f,b,p]).slice(2);
  const fixtures=[];
  const add=(name,expected,wire)=>fixtures.push([name,expected,wire,sender].join('\t'));
  add('transfer','valid',raw);
  add('create','valid',sign(key,domain,{...tx,to:null,data:creation}));
  add('call','valid',sign(key,domain,{...tx,nonce:1,data:'0x123456'}));
  add('large-nonce','valid',sign(key,domain,{...tx,nonce:2n**60n}));
  add('wrong-domain','invalid',sign(key,hexlify(crypto.randomBytes(32)),tx));
  add('unknown-sender','invalid',sign(crypto.generateKeyPairSync('ml-dsa-65').privateKey,domain,tx));
  add('short-proof','invalid',frame(from,body,sig.slice(0,-2)));
  add('changed-proof','invalid',frame(from,body,'0x'+(Number.parseInt(sig.slice(2,4),16)^1).toString(16).padStart(2,'0')+sig.slice(4)));
  for(const [idx,name,replacement] of [[0,'chain','0x01'],[1,'nonce','0x01'],[2,'tip','0x02'],[3,'fee','0x77359401'],[4,'gas','0x061a81'],[5,'recipient','0x'+'11'.repeat(20)],[6,'value','0x01'],[7,'data','0x12']]){
    const fields=decodeRlp(body);fields[idx]=replacement;
    add('changed-'+name,'invalid',frame(from,encodeRlp(fields),sig));
  }
  add('trailing-byte','malformed',raw+'00');
  add('oversized','malformed',raw+'00'.repeat(150001));
  const noncanonical=decodeRlp(body);noncanonical[1]='0x00';
  add('noncanonical-nonce','malformed',frame(from,encodeRlp(noncanonical),sig));
  const access=decodeRlp(body);access[8]=[['0x'+'11'.repeat(20),[]]];
  add('nonempty-access-list','malformed',frame(from,encodeRlp(access),sig));
  fs.writeFileSync(work+'/fixtures.tsv',fixtures.join('\n')+'\n');
  const classpath=work+'/classes'+(process.platform==='win32'?';':':')+dist+'/lib/*';
  execFileSync(process.env.JAVA_HOME+'/bin/javac',['-proc:none','-cp',classpath,'-d',work+'/classes',resolve('OfflineConformance.java')],{stdio:'inherit'});
  const checked=execFileSync(process.env.JAVA_HOME+'/bin/java',['-cp',classpath,'org.hyperledger.besu.ethereum.core.encoding.OfflineConformance',work+'/fixtures.tsv'],{encoding:'utf8'});
  fs.writeFileSync(dir+'/offline-conformance.log',checked);
  console.log(checked);
  if(offline){
    save('offline-result.json',{mode:'v2 overlay',provenance,releaseSmoke,localRelease,fixtureCount:fixtures.length,networkTest:false});
    process.exit(0);
  }
  fs.symlinkSync(dist+'/lib',dir+'/lib');
  fs.mkdirSync(dir+'/bin');
  binary=dir+'/bin/besu';
  const script=fs.readFileSync(stock,'utf8');
  assert.match(script,/^CLASSPATH=/m);
  fs.writeFileSync(binary,script.replace(/^CLASSPATH=/m,'CLASSPATH="$APP_HOME/work/classes":'),{mode:0o700});
}
if(v3){
  (v4?buildPQ:compileV3)(dir,toolchain(localRelease));
  fs.symlinkSync(dist+'/lib',dir+'/lib');
  fs.mkdirSync(dir+'/bin');binary=dir+'/bin/besu';
  const script=fs.readFileSync(stock,'utf8');assert.match(script,/^CLASSPATH=/m);
  fs.writeFileSync(binary,script.replace(/^CLASSPATH=/m,'CLASSPATH="$APP_HOME/work/classes":'),{mode:0o700});
}
const cancun=v4 && prepare && process.env.PQ_LAB_FORK==='cancun';
const config={genesis:{config:{chainId:73991,berlinBlock:0,londonBlock:0,
  ...(cancun?{shanghaiTime:0,cancunTime:0}:{}),
  qbft:{blockperiodseconds:2,epochlength:30000,requesttimeoutseconds:5}},
  nonce:'0x0',timestamp:'0x0',gasLimit:'0x1c9c380',difficulty:'0x1',
  mixHash:'0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365',
  coinbase:'0x'+'00'.repeat(20),alloc:{[sender]:{balance:'0x1000000000000000000'},...(v3?{...genesisRegistry(domain,[entry,...accounts.map(a=>a.entry)]),...scaleFunds,[other]:{balance:'0x1000000000000000000'}}:{})}},
  blockchain:{nodes:{generate:true,count:4}}};
save('config.json',config);
save('manifest.json',{pin,provenance,releaseSmoke,localRelease,version,target,sender,accounts:v3?'state-backed-v3':pq?'compiled-v2':'stock',consensus:v4?'ML-DSA-65 QBFT':'stock',transport:v4?'TLS13 X25519MLKEM768 + ML-DSA-65':'stock',...(v3?{domain,entry,other,replacementPublic:publicKey(replacement),enrolleePublic:publicKey(enrollee)}:pq?{domain,public:account(key)}:{})});
execFileSync(stock,['operator','generate-blockchain-config','--config-file='+dir+'/config.json','--to='+dir+'/chain'],{stdio:'inherit'});
const keys=fs.readdirSync(dir+'/chain/keys').filter(k=>fs.existsSync(dir+'/chain/keys/'+k+'/key.priv')).sort();
assert.equal(keys.length,4);
const peers=keys.map((k,i)=>'enode://'+read('chain/keys/'+k+'/key.pub').replace(/^0x/,'')+'@127.0.0.1:'+(peerBase+i));
if(v4) provision(dir,peers);
if(prepare){
  const pass=crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(dir+'/operator.pass',pass+'\n',{mode:0o600,flag:'wx'});
  fs.writeFileSync(dir+'/operator.pem',key.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:pass}),{mode:0o600,flag:'wx'});
  for(let i=0;i<5;i++)configure(i);
  for(let i=0;i<5;i++)execFileSync(process.env.JAVA_HOME+'/bin/java',
    ['-cp',dir+'/work/classes:'+dist+'/lib/*','org.hyperledger.besu.pq.PeerGate',i<4?peers[i].slice(8).split('@')[0]:read('node4/id').slice(2)],
    {env:{...process.env,PQ_HOME:dir+'/node'+i},stdio:'inherit'});
  execFileSync(process.env.JAVA_HOME+'/bin/jar',['--create','--file',dir+'/pq-besu.jar','-C',dir+'/work/classes','org']);
  save('prepared.json',{dir,domain,sender,fork:cancun?'cancun':'london',genesis:crypto.createHash('sha256').update(fs.readFileSync(dir+'/chain/genesis.json')).digest('hex')});
  console.log('Prepared',dir);
  process.exit(0);
}
const procs=new Map(),validators=[0,1,2,3];
function configure(i){
  const data=dir+'/node'+i;
  fs.mkdirSync(data,{recursive:true});
  save('node'+i+'/static-nodes.json',peers.filter((_,j)=>j!==i));
  const args=['--data-path='+data,'--genesis-file='+dir+'/chain/genesis.json',
    '--p2p-host=127.0.0.1','--p2p-interface=127.0.0.1','--p2p-port='+(peerBase+i),
    '--discovery-enabled=false','--rpc-http-enabled','--rpc-http-host=127.0.0.1',
    '--rpc-http-port='+(rpcBase+i),'--rpc-http-api=ETH,NET,WEB3,TXPOOL','--min-gas-price=0','--sync-mode=FULL',
    '--data-storage-format=FOREST','--bonsai-parallel-tx-processing-enabled=false','--network-id=73991'];
  if(i<4) args.push('--node-private-key-file='+dir+'/chain/keys/'+keys[i]+'/key.priv');
  save('args'+i+'.json',args);
  return {args,data};
}
const metrics=v4 && (scale || process.env.PQ_RELAY_TEST==='1')
  ? (await import('./benchmarks/relay-metrics.mjs')).tracking(dir,5) : null;
function start(i){
  assert.ok(!procs.has(i));
  const {args,data}=configure(i);
  const log=fs.openSync(data+'/process.log','a');
  const child=spawn(binary,args,{stdio:['ignore',log,log],env:{...process.env,...(v4?{PQ_HOME:data}:{}),...metrics?.start(i),BESU_OPTS:'-Xmx512m -XX:ActiveProcessorCount=2'}});
  fs.closeSync(log);
  child.on('error',e=>{child.spawnError=e;});
  procs.set(i,child);
}
async function stop(i){
  const child=procs.get(i);
  if(child&&!child.spawnError&&child.exitCode===null&&!child.signalCode){
    const done=once(child,'exit');
    const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
    child.kill('SIGTERM');
    try{await done;}finally{clearTimeout(timer);}
  }
  if(child)metrics?.stopped(i);
  procs.delete(i);
}
const call=(i,method,...params)=>rpc('http://127.0.0.1:'+(rpcBase+i),method,...params);
const height=async i=>Number(await call(i,'eth_blockNumber'));
let interrupted=false;
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{interrupted=true;});
async function wait(fn,seconds=180){
  const deadline=Date.now()+seconds*1000;
  do {
    if(interrupted) throw Error('Interrupted');
    for(const [i,p] of procs){if(p.spawnError)throw Error('Failed to start node '+i,{cause:p.spawnError});if(p.exitCode!==null||p.signalCode)throw Error('Stopped node '+i+'; see '+dir+'/node'+i+'/process.log');}
    try{if(await fn())return;}catch(e){if(!e.cause?.code?.startsWith('ECONN')&&e.name!=='TimeoutError'&&e.cause?.code!=='ETIMEDOUT')throw e;}
    await sleep(1000);
  }while(Date.now()<deadline);
  throw Error('Timeout: '+fn);
}
async function compare(nodes,h){
  const blocks=await Promise.all(nodes.map(i=>call(i,'eth_getBlockByNumber',toQuantity(h),false)));
  const {hash,stateRoot}=blocks[0];
  for(const b of blocks){
    assert.equal(Number(b.number),h);
    assert.match(b.hash,/^0x[0-9a-f]{64}$/);
    assert.match(b.stateRoot,/^0x[0-9a-f]{64}$/);
    assert.equal(b.hash,hash);
    assert.equal(b.stateRoot,stateRoot);
  }
  fs.appendFileSync(dir+'/trace.jsonl',JSON.stringify({time:Date.now(),nodes,h,hash,stateRoot})+'\n');
}
const atLeast=async(nodes,h)=>(await Promise.all(nodes.map(height))).every(n=>n>=h);
async function send(nonce,to,data,options={}){
  const {signer=key,from=sender,keyVersion=1,op=OP.SEND,newKey,filename='tx'+nonce}=options;
  const tx={chainId:73991,nonce,tip:1,fee:2000000000,gas:500000,to,value:0,data};
  const raw=v3?signV3(signer,domain,from,keyVersion,tx,{op,newKey}):pq?sign(key,domain,tx):await key.signTransaction({type:2,chainId:73991,nonce,to,data,value:0,
    maxPriorityFeePerGas:tx.tip,maxFeePerGas:tx.fee,gasLimit:tx.gas});
  const t=performance.now();
  const id=await call(0,'eth_sendRawTransaction',raw);
  assert.equal(id,keccak256(raw));
  let receipts;
  await wait(async()=>{receipts=await Promise.all(validators.map(i=>call(i,'eth_getTransactionReceipt',id)));return receipts.every(Boolean);});
  save(filename+'.json',{tx,raw,receipts,observedMs:performance.now()-t});
  for(const r of receipts){
    assert.equal(r.status,'0x1');assert.equal(r.from.toLowerCase(),from);
    assert.equal(r.type,v3?'0x72':pq?'0x71':'0x2');assert.equal(r.blockHash,receipts[0].blockHash);
  }
  await assert.rejects(call(0,'eth_sendRawTransaction',raw),e=>e.rpcCode!==undefined&&(v3?/nonce too low|registry binding rejected|invalid signature/i.test(e.message):/nonce too low/i.test(e.message)));
  return receipts[0];
}
async function negativeChecks(){
  const tx={chainId:73991,nonce:0,tip:1,fee:2000000000,gas:400000,to:sender,value:0,data:'0x'};
  const [from,body,sig]=decodeRlp('0x'+sign(key,domain,tx).slice(4));
  const fields=decodeRlp(body);
  fields[5]='0x'+'22'.repeat(20);
  const cases={
    wrongDomain:sign(key,hexlify(crypto.randomBytes(32)),tx),
    changedRecipient:'0x71'+encodeRlp([from,encodeRlp(fields),sig]).slice(2),
    unregistered:sign(crypto.generateKeyPairSync('ml-dsa-65').privateKey,domain,tx),
    short:'0x71'+encodeRlp([from,body,sig.slice(0,-2)]).slice(2)
  };
  const results=[];
  for(const i of validators){
    const before=await call(i,'eth_getBalance',sender,'latest');
    for(const [name,raw] of Object.entries(cases)){
      await assert.rejects(call(i,'eth_sendRawTransaction',raw),e=>{
        results.push({i,name,code:e.rpcCode,message:e.message});
        return e.rpcCode!==undefined&&/invalid signature|PQ proof rejected/i.test(e.message);
      });
    }
    assert.equal(await call(i,'eth_getBalance',sender,'latest'),before);
    assert.equal(Number(await call(i,'eth_getTransactionCount',sender,'pending')),0);
  }
  save('rejections.json',results);
}
async function checkV3Binding(i,address,keyVersion,spki,block){
  const commitment=await call(i,'eth_getStorageAt',REGISTRY,slots.commitment(address),block);
  const active=await call(i,'eth_getStorageAt',REGISTRY,slots.version(address),block);
  assert.equal(BigInt(active),BigInt(keyVersion));assert.equal(commitment.toLowerCase(),keccak256(spki));
}
async function rejectEverywhere(raw,label){
  const result=[];for(const i of validators){await assert.rejects(call(i,'eth_sendRawTransaction',raw),e=>{
    result.push({i,label,code:e.rpcCode,message:e.message});return e.rpcCode!==undefined;
  });}
  fs.appendFileSync(dir+'/v3-rejections.jsonl',JSON.stringify(result)+'\n');
}
async function v3Negative(){
  const tx={chainId:73991,nonce:0,tip:1,fee:2000000000,gas:500000,to:sender,value:0,data:'0x'};
  const ecdsa=await Wallet.createRandom().signTransaction({type:2,chainId:73991,nonce:0,to:sender,gasLimit:500000,maxFeePerGas:2000000000,maxPriorityFeePerGas:1,value:0});
  await rejectEverywhere(ecdsa,'classical-only');
  await rejectEverywhere(signV3(key,hexlify(crypto.randomBytes(32)),sender,1,tx),'wrong-domain');
  await rejectEverywhere(signV3(enrollee,domain,other,1,tx),'unregistered');
  for(const i of validators){assert.equal(Number(await call(i,'eth_getTransactionCount',sender,'pending')),0);await checkV3Binding(i,sender,1,publicKey(key),'latest');}
}
let rotationHeight,postRotationHeight,enrollHeight;
async function v3Lifecycle(contract){
  // Keep a future nonce (one gap) queued before rotation. Its key version must become stale.
  const staleTx={chainId:73991,nonce:4,tip:1,fee:2000000000,gas:500000,to:contract,value:0,data:'0x'};
  const stale=signV3(key,domain,sender,1,staleTx),id=await call(0,'eth_sendRawTransaction',stale);
  assert.equal(id,keccak256(stale));await wait(async()=>Boolean(await call(0,'eth_getTransactionByHash',id)));
  const rotation=await send(2,REGISTRY,'0x',{op:OP.ROTATE,newKey:replacement});rotationHeight=Number(rotation.blockNumber);
  await wait(async()=>(await Promise.all(validators.map(i=>call(i,'eth_getTransactionByHash',id)))).every(x=>x===null));
  await rejectEverywhere(stale,'stale-version-after-rotation');
  const current=await send(3,contract,'0x',{signer:replacement,keyVersion:2});postRotationHeight=Number(current.blockNumber);
  await rejectEverywhere(signV3(replacement,domain,sender,2,{...staleTx,to:REGISTRY},{op:OP.ROTATE,newKey:key}),'historical-key-reuse');
  const enrolled=await send(0,REGISTRY,'0x',{signer:enrollee,from:other,keyVersion:0,op:OP.ENROLL,filename:'enrollment'});enrollHeight=Number(enrolled.blockNumber);
  await send(1,contract,'0x',{signer:enrollee,from:other,keyVersion:1,filename:'enrolled-call'});
  for(const i of validators){await checkV3History(i,contract);}
  save('lifecycle.json',{staleHash:id,rotationHeight,postRotationHeight,enrollHeight,oldKeyRejected:true,queuedStaleEvicted:true,newKeyAddress:sender});
}
async function checkV3Proof(i,address,keyVersion,spki,h){
  const block=toQuantity(h),ks=[slots.version(address),slots.commitment(address)];
  const [header,proof]=await Promise.all([call(i,'eth_getBlockByNumber',block,false),call(i,'eth_getProof',REGISTRY,ks,block)]);
  assert.equal(proof.address.toLowerCase(),REGISTRY);assert.equal(BigInt(proof.nonce),1n);
  assert.equal(proof.codeHash.toLowerCase(),keccak256('0x00'));
  assert.equal(keccak256(proof.accountProof[0]),header.stateRoot);
  const storage=new Map(proof.storageProof.map(p=>[BigInt(p.key).toString(),p]));
  for(const [k,v] of [[ks[0],BigInt(keyVersion)],[ks[1],BigInt(keccak256(spki))]]){
    const entry=storage.get(BigInt(k).toString());assert.ok(entry&&entry.proof.length);assert.equal(BigInt(entry.value),v);
  }
  save('registry-proof-node'+i+'-height'+h+'.json',{height:h,stateRoot:header.stateRoot,proof});
}
async function checkV3History(i,contract){
  await checkV3Proof(i,sender,1,publicKey(key),rotationHeight-1);
  await checkV3Proof(i,sender,2,publicKey(replacement),rotationHeight);
  await checkV3Binding(i,sender,1,publicKey(key),toQuantity(rotationHeight-1));
  await checkV3Binding(i,sender,2,publicKey(replacement),toQuantity(rotationHeight));
  await checkV3Binding(i,other,1,publicKey(enrollee),toQuantity(enrollHeight));
  const old=toQuantity(postRotationHeight);
  for(const [slot,value] of [sender,sender,2].entries())assert.equal(BigInt(await call(i,'eth_getStorageAt',contract,toQuantity(slot),old)),BigInt(value));
  assert.equal(Number(await call(i,'eth_getTransactionCount',sender,old)),4);
}
try{
  validators.forEach(start);
  await wait(()=>atLeast(validators,1));
  await compare(validators,0);
  if(pq) await negativeChecks();if(v3)await v3Negative();
  // London EVM probe. Store CALLER, ORIGIN and the incremented counter in slots 0–2.
  const deployed=await send(0,null,creation);
  const contract=getCreateAddress({from:sender,nonce:0}).toLowerCase();
  assert.equal(deployed.contractAddress.toLowerCase(),contract);
  const receipt=await send(1,contract,'0x');
  const h=Number(receipt.blockNumber);
  await compare(validators,h);
  async function state(i){
    const block=toQuantity(h);
    assert.equal(await call(i,'eth_getCode',contract,block),'0x'+runtime);
    for(const [slot,value] of [sender,sender,1].entries())
      assert.equal(BigInt(await call(i,'eth_getStorageAt',contract,toQuantity(slot),block)),BigInt(value));
    assert.equal(Number(await call(i,'eth_getTransactionCount',sender,block)),2);
  }
  await Promise.all(validators.map(state));
  if(v3)await v3Lifecycle(contract);
  await stop(3);
  const next=await height(0)+2;
  await wait(()=>atLeast([0,1,2],next));
  start(3);
  await wait(()=>atLeast(validators,next));
  await compare(validators,next);
  const end=Math.max(target,next+1);
  let last=next;
  await wait(async()=>{
    const current=Math.min(...await Promise.all(validators.map(height)));
    if(current>last){await compare(validators,current);last=current;}
    return current>=end;
  },end*5+180);
  const started=Date.now();
  start(4);
  await wait(async()=>await height(4)>=end,end*4+180);
  await compare([...validators,4],end);
  await compare([...validators,4],h);
  await compare([...validators,4],0);
  if(v3){await compare([...validators,4],rotationHeight);await compare([...validators,4],postRotationHeight);await compare([...validators,4],enrollHeight);await checkV3History(4,contract);}
  const replayMs=Date.now()-started;
  if(separate && process.env.PQ_QUORUM_TEST==="1"){
    // Fresh network only. The observer cannot substitute for an absent validator.
    await Promise.all([stop(2),stop(3)]);
    await sleep(3000);
    const remaining=[0,1,4];
    const before=await Promise.all(remaining.map(height));
    assert.equal(new Set(before).size,1);
    await compare(remaining,before[0]);
    const t=Date.now();
    await sleep(8000);
    assert.deepEqual(await Promise.all(remaining.map(height)),before);
    const pauseMs=Date.now()-t;
    start(2);start(3);
    const restored=before[0]+2;
    await wait(()=>atLeast([...validators,4],restored));
    await compare([...validators,4],restored);
    save("quorum.json",{rpcBase,peerBase,remaining,pauseMs,haltedAt:before[0],restored});
  }
  if(v4 && process.env.PQ_RELAY_TEST==='1'){
    const {liveRelay}=await import('./benchmarks/live-relay.mjs');
    await liveRelay({metrics,call,start,stop,height,wait,atLeast,compare,sleep,save,
      makeTx:nonce=>signV3(replacement,domain,sender,2,{chainId:73991,nonce,tip:1,fee:2000000000,
        gas:120000,to:other,value:1,data:'0x'})});
  }
  if(scale){
    const {liveScale}=await import('./benchmarks/scale/live.mjs');
    await liveScale({accounts,domain,call,wait,compare,atLeast,metrics,save,seconds});
  }
  save('result.json',{mode:v4?'v4 PQ QBFT and hybrid TLS':v3?'v3 state-backed overlay':pq?'v2 overlay':'stock',height:end,replayMs,contract,restart:true,smoke:end<10000,pinnedSourceReplay:!localRelease&&end>=10000,provenance,releaseSmoke,localRelease});
  console.log('Matched finalised hash and state root at',end);
}finally{await Promise.all([...procs.keys()].map(stop));}
