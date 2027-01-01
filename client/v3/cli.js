import fs from 'node:fs';
import crypto from 'node:crypto';
const useExtension=process.argv[2]==='--privacy';
const {bootstrap,deriveAddress,genesisRegistry,publicKey,REGISTRY,OP,slots,signV3,verifyV3}=
  useExtension?await import('../privacy/wire.mjs'):await import('./wire.js');
import {rpc} from '../wire.js';
const [cmd,...args]=process.argv.slice(useExtension?3:2);
const read=f=>fs.readFileSync(f,'utf8').trim(),json=f=>JSON.parse(read(f));
const stringify=o=>JSON.stringify(o,(_,v)=>typeof v==='bigint'?v.toString():v);
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
function passphrases(count){need(!process.stdin.isTTY,'Pipe passphrase(s) on stdin');const s=read(0);const values=count===1?[s]:JSON.parse(s);need(Array.isArray(values)&&values.length===count&&values.every(v=>typeof v==='string'&&v.length>=16),'Supply passphrases of at least 16 characters');return values;}
function load(file,passphrase){return crypto.createPrivateKey({key:read(file),passphrase});}
function request(path){const r=json(path);need(typeof r.version==='string'&&/^\d{1,20}$/.test(r.version),'version must be decimal string');return {...r,version:BigInt(r.version)};}
switch(cmd){
  case 'generate':{
    need(args.length===1,'generate PEM');const [passphrase]=passphrases(1);const key=crypto.generateKeyPairSync('ml-dsa-65').privateKey;
    fs.writeFileSync(args[0],key.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}),{mode:0o600,flag:'wx'});
    console.log(stringify({address:deriveAddress(publicKey(key)),spki:publicKey(key)}));break;
  }
  case 'bootstrap':{
    need(args.length===2,'bootstrap PEM NETWORK');console.log(stringify(bootstrap(args[1],load(args[0],passphrases(1)[0]))));break;
  }
  case 'genesis-alloc':{
    need(args.length===2,'genesis-alloc NETWORK ENTRIES.json');console.log(stringify(genesisRegistry(args[0],json(args[1]))));break;
  }
  case 'sign':{
    need(args.length===3,'sign PEM NETWORK REQUEST.json');const r=request(args[2]);const op=r.op==='enroll'?OP.ENROLL:r.op==='send'?OP.SEND:r.op==='zkState'?OP.ZK:r.op==='privateState'?OP.PRIVATE:-1;need(Number.isInteger(op)&&op>=0,'unknown operation for this profile');
    console.log(signV3(load(args[0],passphrases(1)[0]),args[1],r.sender,r.version,r.tx,{op}));break;
  }
  case 'rotate':{
    need(args.length===4,'rotate OLD.pem NEW.pem NETWORK REQUEST.json');const r=request(args[3]);need(r.op==='rotate','op must be rotate');const [oldPass,newPass]=passphrases(2);
    console.log(signV3(load(args[0],oldPass),args[2],r.sender,r.version,r.tx,{op:OP.ROTATE,newKey:load(args[1],newPass)}));break;
  }
  case 'verify':{
    need(args.length===1,'verify RAW');console.log(stringify({...verifyV3(read(args[0])),stateVerified:false}));break;
  }
  case 'submit':{
    need(args.length===2,'submit URL RAW');const raw=read(args[1]),tx=verifyV3(raw);
    need(Number(await rpc(args[0],'eth_chainId'))===73991,'Wrong chain ID');
    need((await rpc(args[0],'eth_getStorageAt',REGISTRY,slots.network,'latest')).toLowerCase()===tx.network,'Wrong network discriminator');
    console.log(await rpc(args[0],'eth_sendRawTransaction',raw));break;
  }
  default:throw Error('generate | bootstrap | genesis-alloc | sign | rotate | verify | submit');
}
