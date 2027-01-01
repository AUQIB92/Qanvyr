// SPDX-License-Identifier: Apache-2.0
// Explicit allowlist. No directories are copied from a running network.
import fs from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

process.umask(0o077);
const src=resolve(process.argv[2]), meta=JSON.parse(fs.readFileSync(src+'/release.json'));
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
assert(meta.profile==='core'&&!meta.zk);
assert.equal(sha(src+'/pq-besu.jar'),meta.overlay);
const jar=execFileSync(process.env.JAVA_HOME+'/bin/jar',['tf',src+'/pq-besu.jar'],{encoding:'utf8'});
assert(!/PrivateTransition|ZkTransition/.test(jar));
for(const name of ['PqSeal','PeerGate','VoteStore','NativePQ','ProtocolExtension'])assert(jar.includes('/'+name+'.class'));
const dir=fs.mkdtempSync(resolve('runs','core-bundle-'));
const files=['pq-besu.jar','release.json','package.json','package-lock.json',
  'release/node.mjs','release/network.mjs','registry.js','wire.js','v3/wire.js','v3/cli.js','v3/PROTOCOL.md'];
for(const file of files){
  const from=files.indexOf(file)<2?src+'/'+file:file;
  assert(fs.lstatSync(from).isFile());
  fs.mkdirSync(dirname(dir+'/'+file),{recursive:true});
  fs.copyFileSync(from,dir+'/'+file,fs.constants.COPYFILE_EXCL);
}
assert.equal(sha(dir+'/pq-besu.jar'),meta.overlay);
assert.equal(sha(dir+'/release.json'),sha(src+'/release.json'));
const sums=files.map(f=>sha(dir+'/'+f)+'  '+f).join('\n')+'\n';
fs.writeFileSync(dir+'/SHA256SUMS',sums,{flag:'wx'});
console.log(dir,sha(dir+'/SHA256SUMS'));
