// SPDX-License-Identifier: Apache-2.0
import {generateKeyPairSync} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {delimiter,resolve} from 'node:path';
import {hexlify} from 'ethers';
import {toolchain} from '../../v3/build.js';
import {vector} from './preflight.mjs';
import {install} from '../channel.mjs';
import {OP,REGISTRY,bootstrap,genesisRegistry,signV3} from '../wire.mjs';

// Exercise the same signed transaction decoder, registry, gas schedule and
// processor as the network. This runs after packaging so no test class ships.
export function replay(chain,dir,fixture){
  runProcessor(chain,dir,fixture,true);
}

function runProcessor(chain,dir,fixture,positive){
  const home=dir+'/zk-replay';
  mkdirSync(home);
  const field=pos=>hexlify(fixture.subarray(pos,pos+32));
  const network=field(32);
  const relay=generateKeyPairSync('ml-dsa-65').privateKey;
  const entry=bootstrap(network,relay);
  const alloc=genesisRegistry(network,[entry]);
  alloc[entry.address]={balance:'0x1000000000000000000'};
  install(alloc[REGISTRY].storage,network,[{mode:'zk-v1',network,id:field(64),image:field(0),root:field(96)}]);
  const genesis={config:{chainId:73991,berlinBlock:0,londonBlock:0},nonce:'0x0',timestamp:'0x0',
    gasLimit:'0x1c9c380',difficulty:'0x1',mixHash:'0x'+'00'.repeat(32),coinbase:'0x'+'00'.repeat(20),alloc};
  writeFileSync(home+'/genesis.json',JSON.stringify(genesis));
  writeFileSync(home+'/addresses.tsv',[entry.address,REGISTRY,REGISTRY,entry.spki,entry.spki].join('\t'));
  const payload=fixture.subarray(64),changed=Buffer.from(payload);
  changed[96]^=1;
  const row=(label,status,nonce,data)=>[label,status,1+nonce,signV3(relay,network,entry.address,1,
    {chainId:73991,nonce,tip:1,fee:2000000000,gas:24000000,to:REGISTRY,value:0,data:hexlify(data)},{op:OP.ZK})].join('\t');
  const rows=[row('zk-altered-record','invalid',0,changed)];
  if(positive){
    rows.push(row('zk-transfer','valid',0,payload),row('zk-replay','invalid',1,payload));
  }else{
    for(const size of [137,4096,150001,1048576]){
      const malformed=Buffer.alloc(size,255);
      payload.copy(malformed,0,0,136);
      rows.push(row('zk-invalid-'+size,'invalid',0,malformed));
    }
  }
  writeFileSync(home+'/fixtures.tsv',rows.join('\n'));
  const cp=[home,dir+'/pq-besu.jar',chain.dist+'/lib/*'].join(delimiter);
  execFileSync(chain.javac,['-proc:none','-cp',cp,'-d',home,resolve('v3/StateConformance.java')],{stdio:'inherit'});
  execFileSync(chain.java,['--enable-native-access=ALL-UNNAMED','-cp',cp,
    'org.hyperledger.besu.ethereum.core.encoding.StateConformance',home],{stdio:'inherit',
    env:{...process.env,PQ_ZK_VERIFIER:positive?dir+'/pq-receipt':process.env.PQ_ZK_VERIFIER}});
}

// Standalone rejection exercise only. Never creates a release manifest.
if(process.argv[1]===resolve('privacy/zk/replay.mjs')&&process.argv[2]==='check'){
  const dir=resolve(process.argv[3]);
  const {buildPQ}=await import('../../v4/profile.js');
  const chain=toolchain(true);
  const {classes}=buildPQ(dir,chain,{privacy:true});
  execFileSync(process.env.JAVA_HOME+'/bin/jar',['--create','--file',dir+'/pq-besu.jar','-C',classes,'org']);
  const fixture=Buffer.concat([Buffer.alloc(32,1),vector().journal,Buffer.alloc(128,255)]);
  runProcessor(chain,dir,fixture,false);
}
