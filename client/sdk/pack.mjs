// Build only from explicitly selected source files. Never copy a network directory.
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';

const client=resolve(import.meta.dirname,'..');
const temp=fs.mkdtempSync(join(tmpdir(),'pq-sdk-'));
const stage=join(temp,'package');
try{
  fs.mkdirSync(stage);
  const dest=resolve(client,'sdk','dist');
  fs.mkdirSync(dest,{recursive:true});
  fs.mkdirSync(join(stage,'sdk','compat'),{recursive:true});
  fs.mkdirSync(join(stage,'v3'));
  for(const name of ['sdk/index.js','sdk/browser.js','sdk/compat/viem.js','sdk/ethers.js','sdk/hardhat.js','sdk/pqd.mjs','wire.js','registry.js','v3/wire.js']){
    fs.copyFileSync(join(client,name),join(stage,name));
  }
  fs.copyFileSync(join(client,'sdk','README.md'),join(stage,'README.md'));
  fs.writeFileSync(join(stage,'package.json'),JSON.stringify({
    name:'pqc-besu-sdk',version:'0.3.0',private:true,type:'module',exports:{'.':'./sdk/index.js','./ethers':'./sdk/ethers.js','./hardhat':'./sdk/hardhat.js','./browser':'./sdk/browser.js','./viem':'./sdk/compat/viem.js'},
    engines:{node:'>=26'},dependencies:{ethers:'6.17.0'},peerDependencies:{viem:'^2.38.0'},peerDependenciesMeta:{viem:{optional:true}}
  },null,2));
  execFileSync('npm',['pack','--cache',join(temp,'cache'),'--offline','--ignore-scripts','--pack-destination',dest],{cwd:stage,stdio:'inherit'});
}finally{fs.rmSync(temp,{recursive:true,force:true});}
