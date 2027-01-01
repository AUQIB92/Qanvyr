import fs from 'node:fs';
import crypto from 'node:crypto';
import {account,sign,verify,rpc} from './wire.js';
const [op,a,b,c]=process.argv.slice(2);
const read=p=>fs.readFileSync(p,'utf8').trim();
const json=p=>JSON.parse(read(p));
function password(){
  if(process.stdin.isTTY) throw Error('Pipe a passphrase on stdin');
  const s=read(0);
  if(s.length<16) throw Error('Need at least 16 characters');
  return s;
}
const loadKey=()=>crypto.createPrivateKey({key:read(a),passphrase:password()});
switch(op){
  case 'generate': {
    const passphrase=password();
    const {privateKey}=crypto.generateKeyPairSync('ml-dsa-65');
    fs.writeFileSync(a,privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}),{mode:0o600,flag:'wx'});
    console.log(JSON.stringify(account(privateKey))); break;
  }
  case 'address': console.log(account(loadKey()).sender); break;
  case 'sign': console.log(sign(loadKey(),b,json(c))); break;
  case 'verify': console.log(JSON.stringify(verify(read(a),b,json(c)))); break;
  case 'submit':
    if(Number(await rpc(a,'eth_chainId'))!==73991) throw Error('PQ_NETWORK');
    console.log(await rpc(a,'eth_sendRawTransaction',read(b))); break;
  case 'receipt': console.log(JSON.stringify(await rpc(a,'eth_getTransactionReceipt',b))); break;
  default: throw Error('generate KEY | address KEY | sign KEY DOMAIN TX.json | verify RAW DOMAIN PUB.json | submit URL RAW | receipt URL HASH');
}
