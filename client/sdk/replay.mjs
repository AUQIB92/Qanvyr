// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import {resolve,delimiter} from 'node:path';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {hexlify,keccak256} from 'ethers';
import {bootstrap,genesisRegistry} from '../v3/wire.js';
import {toolchain} from '../v3/build.js';
import {creationArtifact,token} from '../benchmarks/token.mjs';
import {simulated} from './mock.mjs';
import {PQWallet,PQContract} from './index.js';
import {Wallet,JsonRpcProvider,eip1193} from './ethers.js';
import {ContractFactory} from 'ethers';

process.umask(0o077);
const profile=resolve(process.argv[2]),chain=toolchain(true);
const meta=JSON.parse(fs.readFileSync(profile+'/release.json'));
const jar=profile+'/pq-besu.jar';
assert.equal(meta.profile,'core');
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(jar)).digest('hex'),meta.overlay);
const key=crypto.generateKeyPairSync('ml-dsa-65').privateKey;
const domain=hexlify(crypto.randomBytes(32)),entry=bootstrap(domain,key);
const compare=process.argv.includes('--compare');
const selected=process.argv.includes('--ethers')?'ethers':process.argv.includes('--viem')?'viem':'sdk';
const reports={};
for(const mode of compare?['sdk','ethers','viem']:[selected]){
  const dir=fs.mkdtempSync(resolve('runs','sdk-replay-'));
  const {state,provider}=simulated(domain,keccak256(entry.spki),entry.address);
  const wallet=new PQWallet(key,provider);
  const recipient='0x'+'11'.repeat(20);
  const {abi,bytecode}=creationArtifact;
  const expected=token(entry.address,recipient);
  const ethersMode=mode==='ethers';
  const viemMode=mode==='viem';
  assert(!(ethersMode&&viemMode));
  if(viemMode){
    const {workflow}=await import('./compat/workflow.mjs');
    const transport=new JsonRpcProvider(provider);
    const signer=new Wallet(key,transport);
    const bridge=eip1193(signer,{approve:t=>t.domain===domain && t.from===signer.address &&
      t.value===0n && (t.to===null||t.to.toLowerCase()===expected.address)});
    assert.equal((await workflow(bridge,abi,bytecode,domain,recipient)).toLowerCase(),expected.address);
    transport.destroy();
  }else if(ethersMode){
    const transport=new JsonRpcProvider(provider);
    const signer=new Wallet(key,transport);
    const factory=new ContractFactory(abi,bytecode,signer);
    const asset=await factory.deploy('SDK Test','SDK',domain,1000000n);
    await asset.waitForDeployment();
    assert.equal((await asset.getAddress()).toLowerCase(),expected.address);
    await (await asset.setEligible(signer.address,true)).wait();
    await (await asset.setEligible(recipient,true)).wait();
    await (await asset.issue(signer.address,1000000n)).wait();
    for(let i=0;i<96;i++)await (await asset.transfer(recipient,1n)).wait();
    transport.destroy();
  }else{
    const asset=await PQContract.deploy(abi,bytecode,['SDK Test','SDK',domain,1000000n],wallet);
    await asset.write('setEligible',[wallet.address,true]);
    await asset.write('setEligible',[recipient,true]);
    await asset.write('issue',[wallet.address,1000000n]);
    for(let i=0;i<96;i++)await asset.transfer(recipient,1n);
    assert.equal(asset.address,expected.address);
  }
  assert.equal(state.raw.length,100);
  const alloc={...genesisRegistry(domain,[entry]),[entry.address]:{balance:'0x1000000000000000000'}};
  fs.writeFileSync(dir+'/genesis.json',JSON.stringify({config:{chainId:73991,berlinBlock:0,londonBlock:0},
    nonce:'0x0',timestamp:'0x0',gasLimit:'0x1c9c380',difficulty:'0x1',mixHash:'0x'+'00'.repeat(32),coinbase:'0x'+'00'.repeat(20),alloc}));
  fs.writeFileSync(dir+'/pq.txt',state.raw.join('\n'));
  fs.writeFileSync(dir+'/pq.token',expected.address+' '+expected.balanceSlot);
  const cp=[dir,jar,chain.dist+'/lib/*'].join(delimiter);
  execFileSync(chain.javac,['-proc:none','-cp',cp,'-d',dir,'benchmarks/Execution.java'],{stdio:'inherit'});
  const report={overlay:meta.overlay,ethersMode,viemMode,contract:expected.address,transfers:96,roots:{}};
  for(const provider of ['BC','SUN']){
    const out=execFileSync(chain.java,['--enable-native-access=ALL-UNNAMED','-cp',cp,
      'org.hyperledger.besu.ethereum.core.encoding.Execution',dir,'pq','0'],
      {encoding:'utf8',env:{...process.env,PQ_TX_PROVIDER:provider}});
    report.roots[provider]=out.match(/BENCH [^\n]+ (0x[0-9a-f]{64})/)[1];
  }
  assert.equal(report.roots.BC,report.roots.SUN);
  fs.writeFileSync(dir+'/results.json',JSON.stringify(report,null,2));
  console.log('PASS',dir,report);
  reports[mode]=report;
}
if(compare){
  assert.equal(new Set(Object.values(reports).map(r=>r.contract)).size,1);
  assert.equal(new Set(Object.values(reports).flatMap(r=>Object.values(r.roots))).size,1);
  const out=fs.mkdtempSync(resolve('runs','sdk-comparison-'));
  fs.writeFileSync(out+'/results.json',JSON.stringify({rpc:'simulated',execution:'Besu in-memory',reports},null,2));
  console.log('Matched all six state roots',out);
}
