// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import crypto from 'node:crypto';
import {hexlify} from 'ethers';
import {bootstrap,genesisRegistry,signV3} from '../../v3/wire.js';
import {sharedToken} from '../token.mjs';

export function generate(root){
  const network=hexlify(crypto.randomBytes(32)),recipient='0x'+'11'.repeat(20);
  const keys=Array.from({length:101},()=>{
    const key=crypto.generateKeyPairSync('ml-dsa-65').privateKey;
    return {key,entry:bootstrap(network,key)};
  });
  const balances=Object.fromEntries(keys.map(({entry})=>[entry.address,{balance:'0x1000000000000000000'}]));
  const alloc={...genesisRegistry(network,keys.map(k=>k.entry)),...balances};
  const genesis=JSON.stringify({config:{chainId:73991,berlinBlock:0,londonBlock:0},nonce:'0x0',timestamp:'0x0',
    gasLimit:'0x1c9c380',difficulty:'0x1',mixHash:'0x'+'00'.repeat(32),coinbase:'0x'+'00'.repeat(20),alloc});
  for(const n of [1,10,100])for(const asset of ['native','token']){
    const dir=root+'/'+asset+'-'+n;
    fs.mkdirSync(dir);
    fs.writeFileSync(dir+'/genesis.json',genesis);
    const t=asset==='token'?sharedToken(keys[100].entry.address,recipient,keys.slice(0,n).map(k=>k.entry.address)):null;
    if(t)fs.writeFileSync(dir+'/pq.token',[t.address,t.balanceSlot,t.setup.length].join(' '));
    const nonces=keys.map(()=>0);
    const fd=fs.openSync(dir+'/pq.txt','wx');
    try{
      for(let i=0;i<3000;i++){
        const setup=t?.setup[i];
        const idx=setup?100:i%n;
        const {key,entry}=keys[idx];
        const raw=signV3(key,network,entry.address,1,{chainId:73991,nonce:nonces[idx]++,tip:1,fee:2000000000,
          gas:setup?(i===0?5000000:200000):t?200000:120000,...(setup??t?.transfer??{to:recipient,value:1,data:'0x'})});
        fs.writeFileSync(fd,raw+'\n');
      }
    }finally{fs.closeSync(fd);}
    fs.writeFileSync(dir+'/nonces.json',JSON.stringify(nonces));
    console.log('Prepared',dir);
  }
  fs.writeFileSync(root+'/ready','1');
}
