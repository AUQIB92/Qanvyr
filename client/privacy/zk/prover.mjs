// SPDX-License-Identifier: Apache-2.0
import {spawnSync} from 'node:child_process';
import {pinned,check} from './integrity.mjs';

function invoke(command,input,approved){
  const {PQ_ZK_PROVER:bin,PQ_ZK_PROVER_SHA256:binHash,PQ_ZK_ELF:elf,PQ_ZK_ELF_SHA256:elfHash}=process.env;
  pinned(bin,binHash);
  pinned(elf,elfHash);
  const args=command==='image'?['image',elf]:['prove',elf,approved];
  const p=spawnSync(bin,args,{input,maxBuffer:2**21,timeout:1800000,env:{PATH:'/usr/bin:/bin'}});
  if(p.status!==0)throw Error('Local prover failed during '+command+' (exit '+(p.status??p.signal??'unavailable')+')');
  return p.stdout;
}

export function imageId(){
  const id=invoke('image',Buffer.alloc(0));
  check(id.length===32&&id.some(b=>b!==0));
  return '0x'+id.toString('hex');
}

export function proveLocal(input,approved){
  check(Buffer.isBuffer(input)&&input.length===804&&/^0x[0-9a-f]{64}$/.test(approved));
  check(imageId()===approved);
  const result=invoke('prove',input,approved);
  check(result.length>200&&result.length<=1048640&&'0x'+result.subarray(0,32).toString('hex')===approved);
  return result;
}
