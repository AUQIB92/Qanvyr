import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {tracking,delta,counters} from './relay-metrics.mjs';

test('metrics preserve previous incarnations and count phase deltas once',async t=>{
  const root=fs.mkdtempSync(join(os.tmpdir(),'relay-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const metrics=tracking(root,2);
  const dir=metrics.start(0).PQ_RELAY_METRICS_DIR;
  fs.writeFileSync(dir+'/final',JSON.stringify([2,300,200,180,1,700,250]));
  metrics.stopped(0);
  const before=await metrics.snapshot();
  const next=metrics.start(0).PQ_RELAY_METRICS_DIR;
  const promise=metrics.snapshot();
  assert(fs.existsSync(next+'/request'));
  fs.writeFileSync(next+'/snapshot',JSON.stringify([1,80,60,55,1,350,90]));
  const after=await promise;
  const summary=delta(before,after);
  assert.equal(summary.total.tlsBytes,90);
  assert.equal(summary.total.stockBytes-summary.total.selectedBytes,5);
  assert.equal(summary.nodes[1].frames,0);
  assert.equal(after[0][6],340);
  assert.throws(()=>delta(after,before));
});
test('reject impossible counter values',()=>{
  for(const row of [[1,2,3],[1,80,60,70,0,0,0],[1,80,60,50,2,0,0],[1,80,60,55,1,-1,0]])assert.throws(()=>counters(row));
});
