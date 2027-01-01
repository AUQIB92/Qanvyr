// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {Wallet,decodeRlp,encodeRlp,computeAddress} from 'ethers';
import {compileV3,toolchain} from '../v3/build.js';

export function buildPQ(dir,chain,options={}){
  const build=compileV3(dir,chain,options);
  execFileSync('python3',[resolve('v4/build.py'),chain.source,chain.dist,build.classes],{stdio:'inherit'});
  return build;
}

export function provision(dir,peers){
  const observer=Wallet.createRandom();
  const ids=peers.map(p=>p.split('@')[0].slice(8));
  ids.push(observer.signingKey.publicKey.slice(4));
  const path=dir+'/chain/genesis.json';
  const genesis=JSON.parse(fs.readFileSync(path,'utf8'));
  const extra=decodeRlp(genesis.extraData);
  assert.deepEqual(extra[1].map(x=>x.toLowerCase()).sort(),
    ids.slice(0,4).map(x=>computeAddress('0x04'+x).toLowerCase()).sort());
  const roster=ids.map((id,i)=>{
    assert.match(id,/^[a-fA-F0-9]{128}$/);
    const home=dir+'/node'+i;
    fs.mkdirSync(home,{mode:0o700});
    const write=(name,data)=>fs.writeFileSync(home+'/'+name,data,{mode:0o600,flag:'wx'});
    write('id','0x'+id);
    if(i<4){
      fs.mkdirSync(home+'/votes',{mode:0o700});
      for(const name of ['lock',18,19,20,21,255])write('votes/'+name,'');
    }
    if(i===4)write('key',observer.privateKey.slice(2));
    function generate(name){
      const pair=crypto.generateKeyPairSync('ml-dsa-65');
      write(name+'.der',pair.privateKey.export({type:'pkcs8',format:'der'}));
      return pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
    }
    write('password',crypto.randomBytes(32).toString('hex')+'\n');
    const keytool=(...args)=>execFileSync(process.env.JAVA_HOME+'/bin/keytool',
      [...args,'-alias','peer','-keystore','tls.p12','-storepass:file','password'],{cwd:home});
    keytool('-genkeypair','-keyalg','EC','-groupname','secp256r1','-dname','CN=besu-'+i,'-validity','30');
    keytool('-exportcert','-file',dir+'/tls'+i+'.cer');
    return ['0x'+id,generate('peer'),i<4?generate('vote'):'-'].join(' ');
  }).join('\n')+'\n';
  fs.writeFileSync(dir+'/roster',roster,{flag:'wx'});
  extra[0]='0x'+crypto.createHash('sha256').update(roster).digest('hex');
  genesis.extraData=encodeRlp(extra);
  fs.writeFileSync(path,JSON.stringify(genesis,null,2));
}

if(process.argv[1]===resolve('v4/profile.js')){
  process.umask(0o077);
  fs.mkdirSync('runs',{recursive:true});
  const dir=fs.mkdtempSync(resolve('runs','pq-build-'));
  const chain=toolchain(!process.argv.includes('--source'));
  assert(process.argv.slice(2).every(x=>['--source','--privacy','--zk'].includes(x)),'Unknown build option');
  const privacy=process.argv.includes('--zk')||process.argv.includes('--privacy');
  const {classes}=buildPQ(dir,chain,{privacy});
  execFileSync(process.env.JAVA_HOME+'/bin/jar',['--create','--date=2026-01-01T00:00:00Z','--file',dir+'/pq-besu.jar','-C',classes,'org'],{stdio:'inherit'});
  const filesInJar=execFileSync(process.env.JAVA_HOME+'/bin/jar',['tf',dir+'/pq-besu.jar'],{encoding:'utf8'});
  for(const name of ['PrivateTransition','ZkTransition'])assert.equal(filesInJar.includes('/'+name+'.class'),privacy,'Unexpected profile contents');
  const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const files=['bin/besu',...fs.readdirSync(chain.dist+'/lib').filter(f=>f.endsWith('.jar')).sort().map(f=>'lib/'+f)];
  let zk;
  if(process.argv.includes('--zk')){
    const {preflight}=await import('../privacy/zk/preflight.mjs');
    const {PQ_ZK_VERIFIER,PQ_ZK_SHA256,PQ_ZK_FIXTURE}=process.env;
    const sample=fs.readFileSync(PQ_ZK_FIXTURE);
    const image=preflight(PQ_ZK_VERIFIER,PQ_ZK_SHA256,sample);
    if(process.env.PQ_ZK_IMAGE)assert.equal(image,process.env.PQ_ZK_IMAGE,'Guest image mismatch');
    if(process.env.PQ_ZK_FIXTURE_SHA256)assert.equal(crypto.createHash('sha256').update(sample).digest('hex'),process.env.PQ_ZK_FIXTURE_SHA256);
    fs.copyFileSync(PQ_ZK_VERIFIER,dir+'/pq-receipt');
    fs.chmodSync(dir+'/pq-receipt',0o500);
    fs.writeFileSync(dir+'/proof.bin',sample,{flag:'wx'});
    assert.equal(hash(dir+'/pq-receipt'),PQ_ZK_SHA256);
    const {replay}=await import('../privacy/zk/replay.mjs');
    replay(chain,dir,sample);
    zk={image,verifier:PQ_ZK_SHA256,fixture:hash(dir+'/proof.bin')};
  }
  const manifest=JSON.stringify({profile:privacy?'privacy':'core',zk,provenance:chain.provenance,upstream:chain.pin,
    overlay:hash(dir+'/pq-besu.jar'),distribution:Object.fromEntries(files.map(f=>[f,hash(chain.dist+'/'+f)]))},null,2);
  fs.writeFileSync(dir+'/release.json',manifest);
  console.log(dir+'/pq-besu.jar','manifest SHA-256',hash(dir+'/release.json'));
}
