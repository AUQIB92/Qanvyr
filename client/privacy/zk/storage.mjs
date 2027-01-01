// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';

// Publish a complete file without replacing an existing snapshot. A crash
// before publication leaves the previous snapshot intact.
export function publish(path,value){
  const dir=dirname(path), tmp=join(dir,'.zk-'+randomUUID());
  const fd=fs.openSync(tmp,'wx',0o600);
  try{
    try{
      fs.writeFileSync(fd,JSON.stringify(value));
      fs.fsyncSync(fd);
    }finally{fs.closeSync(fd);}
    fs.linkSync(tmp,path);
  }finally{fs.unlinkSync(tmp);}
  const d=fs.openSync(dir,'r');
  try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
}
