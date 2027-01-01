// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {isIPv4} from 'node:net';
import assert from 'node:assert/strict';
import {Wallet,computeAddress,encodeRlp} from 'ethers';
import {REGISTRY,genesisRegistry,slots} from '../v3/wire.js';

process.umask(0o077);
const [cmd,network,...args]=process.argv.slice(2);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const save=(path,b)=>fs.writeFileSync(path,b,{flag:'wx',mode:0o600});
const read=path=>JSON.parse(fs.readFileSync(path,'utf8'));
const payload=(m,role)=>Buffer.from(JSON.stringify(['PQC-BESU/roster/1',network,role,m.index,m.ip,m.id,m.peer,m.vote,sha(Buffer.from(m.cert,'base64'))]));
if(cmd==='domain'){
  console.log('0x'+crypto.randomBytes(32).toString('hex'));
  process.exit(0);
}
assert.match(network,/^0x[0-9a-f]{64}$/);
assert(BigInt(network)>0n);

if(cmd==='identity'){
  const [number,ip,secrets,publication]=args;
  assert.match(number,/^[0-4]$/);
  assert(isIPv4(ip));
  const index=Number(number);
  const dir=resolve(secrets);
  fs.mkdirSync(dir,{mode:0o700});
  const wallet=Wallet.createRandom();
  save(dir+'/key',wallet.privateKey.slice(2));
  save(dir+'/password',crypto.randomBytes(32).toString('hex')+'\n');
  const keytool=(...options)=>execFileSync(process.env.JAVA_HOME+'/bin/keytool',
    [...options,'-alias','peer','-keystore','tls.p12','-storepass:file','password'],{cwd:dir});
  keytool('-genkeypair','-keyalg','EC','-groupname','secp256r1','-dname','CN=besu-'+index,'-validity','365');
  const cert=keytool('-exportcert').toString('base64');
  const m={index,ip,id:'0x'+wallet.signingKey.publicKey.slice(4),cert,vote:'-'};
  const roles=index===4?['peer']:['peer','vote'];
  const keys={};
  for(const role of roles){
    const pair=crypto.generateKeyPairSync('ml-dsa-65');
    save(dir+'/'+role+'.der',pair.privateKey.export({format:'der',type:'pkcs8'}));
    keys[role]=pair.privateKey;
    m[role]=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
  }
  for(const role of roles)m[role+'Proof']=crypto.sign(null,payload(m,role),keys[role]).toString('base64');
  save(publication,JSON.stringify(m,null,2));
}else if(cmd==='assemble'){
  const [dest,accounts,...files]=args;
  const channels=files.length===6?read(files.pop()):[];
  assert(Array.isArray(channels),'Invalid channel list');
  assert.equal(files.length,5);
  const members=files.map(read).sort((a,b)=>a.index-b.index);
  const entries=read(accounts);
  assert(Array.isArray(entries)&&entries.length>0);
  const alloc=genesisRegistry(network,entries);
  if(channels.length){
    const {install}=await import('../privacy/channel.mjs');
    alloc[REGISTRY].storage[slots.profile]='0x'+'0'.repeat(63)+'1';
    install(alloc[REGISTRY].storage,network,channels);
  }
  const used=new Set();
  for(const c of channels)for(const key of (c.keys??[]))used.add(Buffer.from(key.slice(2),"hex").toString("base64"));
  function unique(x){assert(!used.has(x),'Repeated identity or endpoint');used.add(x);}
  for(const e of entries){
    unique(Buffer.from(e.spki.slice(2),'hex').toString('base64'));
    assert.match(e.wei,/^[1-9][0-9]{0,76}$/);
    alloc[e.address]={balance:'0x'+BigInt(e.wei).toString(16)};
  }
  const roster=members.map((m,i)=>{
    assert.equal(m.index,i);
    assert(isIPv4(m.ip));unique(m.ip);
    assert.match(m.id,/^0x[0-9a-f]{128}$/);unique(m.id);
    const cert=new crypto.X509Certificate(Buffer.from(m.cert,'base64'));
    assert(cert.verify(cert.publicKey)&&Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now());
    unique(cert.publicKey.export({type:'spki',format:'der'}).toString('base64'));
    if(i===4)assert.equal(m.vote,'-');
    for(const role of i===4?['peer']:['peer','vote']){
      const pub=crypto.createPublicKey({type:'spki',format:'der',key:Buffer.from(m[role],'base64')});
      assert.equal(pub.asymmetricKeyType,'ml-dsa-65');
      assert.equal(pub.export({type:'spki',format:'der'}).toString('base64'),m[role]);
      unique(m[role]);
      assert(crypto.verify(null,payload(m,role),pub,Buffer.from(m[role+'Proof'],'base64')));
    }
    return [m.id,m.peer,m.vote,sha(cert.raw),m.ip].join(' ');
  }).join('\n')+'\n';
  const committee=members.slice(0,4).map(m=>computeAddress('0x04'+m.id.slice(2)).toLowerCase()).sort();
  const genesis=JSON.stringify({config:{chainId:73991,berlinBlock:0,londonBlock:0,
    qbft:{blockperiodseconds:2,epochlength:30000,requesttimeoutseconds:5}},
    nonce:'0x0',timestamp:'0x0',gasLimit:'0x1c9c380',difficulty:'0x1',
    mixHash:'0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365',
    coinbase:'0x'+'00'.repeat(20),alloc,extraData:encodeRlp(['0x'+sha(roster),committee,[],'0x',[]])},null,2);
  fs.mkdirSync(dest);
  fs.mkdirSync(dest+'/chain');
  save(dest+'/chain/genesis.json',genesis);
  save(dest+'/roster',roster);
  members.forEach(m=>save(dest+'/tls'+m.index+'.cer',Buffer.from(m.cert,'base64')));
  console.log('Genesis SHA-256',sha(genesis));
}else throw Error('Expected domain, identity or assemble');
