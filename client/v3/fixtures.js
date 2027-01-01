import fs from 'node:fs';
import crypto from 'node:crypto';
import {Wallet,getCreateAddress,encodeRlp,decodeRlp,hexlify} from 'ethers';
import {creation} from '../probe.js';
import {REGISTRY,OP,bootstrap,deriveAddress,publicKey,genesisRegistry,signV3,verifyV3} from './wire.js';
export async function fixtures(dir,target=5){
  const key=()=>crypto.generateKeyPairSync('ml-dsa-65').privateKey;
  const a=key(),b=key(),c=key();
  const network=hexlify(crypto.randomBytes(32)),entry=bootstrap(network,a),sender=entry.address,other=deriveAddress(publicKey(c));
  const genesis={config:{chainId:73991,homesteadBlock:0,eip150Block:0,eip155Block:0,eip158Block:0,byzantiumBlock:0,constantinopleBlock:0,petersburgBlock:0,istanbulBlock:0,berlinBlock:0,londonBlock:0},nonce:'0x0',timestamp:'0x0',gasLimit:'0x1c9c380',difficulty:'0x1',mixHash:'0x'+'00'.repeat(32),coinbase:'0x'+'00'.repeat(20),alloc:{...genesisRegistry(network,[entry]),[sender]:{balance:'0x1000000000000000000'},[other]:{balance:'0x1000000000000000000'}}};
  fs.writeFileSync(dir+'/genesis.json',JSON.stringify(genesis,null,2));
  fs.writeFileSync(dir+'/manifest.json',JSON.stringify({network,sender,other,entry},null,2));
  const contract=getCreateAddress({from:sender,nonce:0}).toLowerCase();
  const tx=(nonce,to,data='0x')=>({chainId:73991,nonce,tip:1,fee:2000000000,gas:500000,to,value:0,data});
  const rows=[];const add=(label,expected,h,raw)=>rows.push([label,expected,h,raw].join('\t'));
  const create=signV3(a,network,sender,1,tx(0,null,creation));
  const call=signV3(a,network,sender,1,tx(1,contract));
  const rotate=signV3(a,network,sender,1,tx(2,REGISTRY),{op:OP.ROTATE,newKey:b});
  const stale=signV3(a,network,sender,1,tx(3,contract));const current=signV3(b,network,sender,2,tx(3,contract));
  const oldReuse=signV3(b,network,sender,2,tx(4,REGISTRY),{op:OP.ROTATE,newKey:a});
  const enroll=signV3(c,network,other,0,tx(0,REGISTRY),{op:OP.ENROLL});
  const classical=await Wallet.createRandom().signTransaction({type:2,chainId:73991,nonce:0,to:sender,gasLimit:500000,maxFeePerGas:2000000000,maxPriorityFeePerGas:1,value:0});
  add('classical-only','invalid',1,classical);
  add('wrong-network','invalid',1,signV3(a,'0x'+'aa'.repeat(32),sender,1,tx(0,contract)));
  add('create','valid',1,create);add('call-before-rotation','valid',2,call);
  add('stale-before-rotation','future',2,stale); // valid binding, future nonce
  const f=decodeRlp('0x'+rotate.slice(4));f[8]='0x'+(parseInt(f[8].slice(2,4),16)^1).toString(16).padStart(2,'0')+f[8].slice(4);
  add('replacement-before-rotation','invalid',3,signV3(b,network,sender,1,tx(2,contract)));
  add('tampered-new-proof','invalid',3,'0x72'+encodeRlp(f).slice(2));
  add('rotation','valid',3,rotate);
  add('stale-after-rotation','invalid',3,stale);
  add('old-key-current-version','invalid',3,signV3(a,network,sender,2,tx(3,contract)));
  add('replay-rotation','invalid',3,rotate);
  add('new-key-call','valid',3,current);
  add('historical-key-reuse','invalid',4,oldReuse);
  add('unregistered-send','invalid',4,signV3(c,network,other,1,tx(0,contract)));
  add('enroll','valid',4,enroll);add('duplicate-enroll','invalid',4,enroll);
  add('enrolled-send','valid',5,signV3(c,network,other,1,tx(1,contract)));
  for(const opcode of ['0x03','0x04','0x05']){
    const ext=decodeRlp('0x'+current.slice(4));ext[4]=opcode;
    add('disabled-extension-'+opcode,'malformed',6,'0x72'+encodeRlp(ext).slice(2));
  }
  add('trailing-data','malformed',6,current+'00');
  const m=decodeRlp('0x'+current.slice(4));m[3]='0x0002';add('noncanonical-version','malformed',6,'0x72'+encodeRlp(m).slice(2));
  for(const r of [create,call,rotate,current,enroll])verifyV3(r);
  fs.writeFileSync(dir+'/fixtures.tsv',rows.join('\n')+'\n');
  fs.writeFileSync(dir+'/pool-fixtures.tsv',[signV3(a,network,sender,1,tx(5,contract)),signV3(b,network,sender,2,tx(4,contract))].join('\n')+'\n');
  fs.writeFileSync(dir+'/addresses.tsv',[sender,other,contract,publicKey(a),publicKey(b),publicKey(c)].join('\t')+'\n');
  if(target>5){const long=[];let nonce=4;for(let h=100;h<=target;h+=100){const raw=signV3(b,network,sender,2,tx(nonce++,contract));long.push(['periodic-rotated-call-'+h,'valid',h,raw].join('\t'));}fs.writeFileSync(dir+'/long-fixtures.tsv',long.join('\n')+'\n');}
  return rows.length;
}
