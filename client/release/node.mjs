// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {isIPv4} from 'node:net';
import {Wallet,toBeHex} from 'ethers';
import {REGISTRY,slots} from '../v3/wire.js';

process.umask(0o077);
const [command,number,publicDir,keyDir,release,distribution]=process.argv.slice(2);
assert(['initialize','start'].includes(command));
assert.match(number,/^[0-4]$/);
const index=Number(number);
const [root,secrets,build,dist]=[publicDir,keyDir,release,distribution].map(p=>fs.realpathSync(p));
const home=root+'/node'+number;
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read=file=>fs.readFileSync(file,'utf8').trim();
const put=(file,data)=>fs.writeFileSync(file,data,{flag:'wx',mode:0o600});
const genesis=root+'/chain/genesis.json';
const zkEnv={};
const manifest=build+'/release.json';
const jar=build+'/pq-besu.jar';
const {PQ_GENESIS_SHA256,PQ_RELEASE_SHA256,JAVA_HOME}=process.env;
assert(JAVA_HOME && !secrets.startsWith(root+'/') && secrets!==root);
assert.equal(digest(genesis),PQ_GENESIS_SHA256,'Unapproved genesis');
const storage=JSON.parse(read(genesis)).alloc[REGISTRY].storage;
assert.equal(digest(manifest),PQ_RELEASE_SHA256,'Unapproved build');
const meta=JSON.parse(read(manifest));
assert.equal(digest(jar),meta.overlay);
assert.equal(storage[slots.profile]??null,meta.profile==='core'?null:toBeHex(1,32),'Incompatible network profile');
assert(['core','privacy'].includes(meta.profile),'Rebuild with an explicit protocol profile');
const image=meta.profile==='privacy'?storage[(await import('../privacy/channel.mjs')).slot(toBeHex(0,32),'zkEnabled')]:null;
if(image){
  const {preflight}=await import('../privacy/zk/preflight.mjs');
  assert(meta.zk&&meta.zk.image===image,'Missing verified release for this genesis image');
  const PQ_ZK_VERIFIER=build+'/pq-receipt',PQ_ZK_SHA256=meta.zk.verifier;
  assert.equal(digest(build+'/proof.bin'),meta.zk.fixture);
  assert.equal(preflight(PQ_ZK_VERIFIER,PQ_ZK_SHA256,fs.readFileSync(build+'/proof.bin')),image);
  Object.assign(zkEnv,{PQ_ZK_VERIFIER,PQ_ZK_SHA256});
}
for(const [path,hash] of Object.entries(meta.distribution))assert.equal(digest(dist+'/'+path),hash,path);
const rows=read(root+'/roster').split('\n').map(row=>row.split(' ')[0]);
const ips=read(root+'/roster').split('\n').map(row=>row.split(' ')[4]);
assert.equal(ips.length,5);
assert(ips.every(ip=>isIPv4(ip)&&!ip.startsWith('127.')&&ip!=='0.0.0.0'));
assert.equal(new Set(ips).size,5);
assert.equal(rows.length,5);
assert(rows.every(id=>/^0x[0-9a-f]{128}$/.test(id)));
for(const name of ['key','tls.p12','password','peer.der',...(index<4?['vote.der']:[])]){
  const stat=fs.lstatSync(secrets+'/'+name);
  assert(stat.isFile() && (stat.mode&0o077)===0,'Private credentials required');
}
assert.equal('0x'+new Wallet(read(secrets+'/key')).signingKey.publicKey.slice(4),rows[index]);
const memberKeys=read(root+'/roster').split('\n')[index].split(' ');
for(const role of (index<4?['peer','vote']:['peer'])){
  const der=fs.readFileSync(secrets+'/'+role+'.der');
  try{
    const key=crypto.createPrivateKey({key:der,format:'der',type:'pkcs8'});
    assert.equal(key.asymmetricKeyType,'ml-dsa-65');
    assert.equal(crypto.createPublicKey(key).export({type:'spki',format:'der'}).toString('base64'),memberKeys[role==='peer'?1:2],'Credential mismatch');
  }finally{der.fill(0);}
}
for(let i=0;i<5;i++){
  const cert=root+'/tls'+i+'.cer';
  assert.equal(digest(cert),read(root+'/roster').split('\n')[i].split(' ')[3],'Certificate pin mismatch');
  const x=new crypto.X509Certificate(fs.readFileSync(cert));
  assert(Date.parse(x.validFrom)<=Date.now()&&Date.parse(x.validTo)>Date.now(),'Certificate outside validity period');
}
const marker=secrets+'/bound-network';
const binding=JSON.stringify([PQ_GENESIS_SHA256,number,home]);
const votes=['18','19','20','21','255'];
if(command==='initialize'){
  assert(!fs.existsSync(home)&&!fs.existsSync(marker),'Already initialized. Preserve existing signing state.');
  fs.mkdirSync(home);
  put(home+'/id',rows[index]);
  if(index<4){
    fs.mkdirSync(home+'/votes');
    put(home+'/votes/lock','');
    for(const type of votes)put(home+'/votes/'+type,Buffer.of(0));
  }
  put(marker,binding);
  console.log('Initialized',home);
  process.exit(0);
}
assert.equal(read(marker),binding);
assert.equal(read(home+'/id'),rows[index]);
if(index<4)for(const type of votes){
  const record=fs.readFileSync(home+'/votes/'+type);
  assert(record.length===3398||record.equals(Buffer.of(0)),'Invalid signing record');
}
const peers=rows.flatMap((id,i)=>i===index?[]:['enode://'+id.slice(2)+'@'+ips[i]+':30303']);
const temp=home+'/static-'+crypto.randomUUID();
put(temp,JSON.stringify(peers));
fs.renameSync(temp,home+'/static-nodes.json');
const script=read(dist+'/bin/besu');
const libs=script.match(/^CLASSPATH=(.+)$/m)[1].split(':').map(entry=>{
  assert(entry.startsWith('$APP_HOME/lib/'));
  const name=entry.slice(10);
  assert(Object.hasOwn(meta.distribution,name),name);
  return dist+'/'+name;
});
const opts=script.match(/DEFAULT_JVM_OPTS='([^']+)'/)[1].split('" "').map(x=>x.replace(/^"|"$/g,'').replace('$APP_HOME',dist));
const java=JAVA_HOME+'/bin/java';
const env={...zkEnv,JAVA_HOME,PATH:JAVA_HOME+'/bin:/usr/bin:/bin',PQ_HOME:home,PQ_CREDENTIALS:secrets,PQ_GENESIS_SHA256};
const args=[java,...opts,'-cp',[jar,...libs].join(':'),'org.hyperledger.besu.Besu',
  '--data-path='+home,'--genesis-file='+genesis,'--node-private-key-file='+secrets+'/key',
  '--p2p-interface='+ips[index],'--p2p-host='+ips[index],'--p2p-port=30303',
  '--discovery-enabled=false','--nat-method=NONE','--sync-mode=FULL','--network-id=73991',
  '--data-storage-format=FOREST','--bonsai-parallel-tx-processing-enabled=false',
  '--rpc-http-enabled='+(index===4),'--rpc-http-host=127.0.0.1','--rpc-http-api=ETH,NET,WEB3',
  '--min-gas-price=1000000000'];
console.log('Starting PQ node',number,meta.provenance,PQ_RELEASE_SHA256);
process.execve(java,args,env);
