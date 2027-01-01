// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';

const names=['frames','rawBytes','stockBytes','selectedBytes','smallerFrames','encoderNs','tlsBytes'];
export function counters(row){
  assert.equal(row.length,names.length);
  assert(row.every(n=>Number.isSafeInteger(n)&&n>=0));
  const obj=Object.fromEntries(names.map((k,i)=>[k,row[i]]));
  assert(obj.smallerFrames<=obj.frames && obj.selectedBytes<=obj.stockBytes);
  return obj;
}
const zero=()=>names.map(()=>0);
export function delta(before,after){
  const total=zero();
  const nodes=after.map((row,i)=>counters(row.map((n,j)=>{
    const d=n-before[i][j];
    total[j]+=d;
    return d;
  })));
  return {nodes,total:counters(total)};
}
export function tracking(root,count){
  const instances=Array.from({length:count},()=>[]);
  function start(i){
    const dir=fs.mkdtempSync(root+'/metrics-'+i+'-');
    instances[i].push({dir,active:true});
    return {PQ_RELAY_METRICS_DIR:dir};
  }
  function resources(){
    function size(dir){
      return fs.readdirSync(dir,{withFileTypes:true}).reduce((n,f)=>{
        const path=dir+'/'+f.name;
        try{return n+(f.isDirectory()?size(path):f.isFile()?fs.statSync(path).size:0)}
        catch(e){if(e.code==='ENOENT')return n;throw e}
      },0);
    }
    return instances.map((list,i)=>{
      const instance=list.at(-1);
      if(!instance?.active)return null;
      const [cpuNs,heapBytes]=JSON.parse(fs.readFileSync(instance.dir+'/snapshot.resources'));
      return {cpuNs,heapBytes,storageBytes:size(root+'/node'+i+'/database')};
    });
  }
  function stopped(i){instances[i].at(-1).active=false;}
  async function read({dir,active}){
    const path=dir+(active?'/snapshot':'/final');
    if(active){
      fs.rmSync(path,{force:true});
      fs.writeFileSync(dir+'/request','',{flag:'wx'});
      for(let n=0;n<200&&!fs.existsSync(path);n++)await sleep(25);
    }
    assert(fs.existsSync(path),'Missing relay counters at '+path);
    const values=JSON.parse(fs.readFileSync(path,'utf8'));
    counters(values);
    return values;
  }
  async function snapshot(){
    return Promise.all(instances.map(async list=>{
      const rows=await Promise.all(list.map(read));
      return rows.reduce((a,b)=>a.map((n,j)=>n+b[j]),zero());
    }));
  }
  return {start,stopped,snapshot,resources};
}
