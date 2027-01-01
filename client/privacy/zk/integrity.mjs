// SPDX-License-Identifier: Apache-2.0
import {createHash} from 'node:crypto';
import {readFileSync,statSync,realpathSync} from 'node:fs';

export function check(ok){if(!ok)throw Error('Invalid channel, credential, instruction or proof');}
const digest=b=>createHash('sha256').update(b).digest('hex');
export function pinned(path,sha){
  check(path?.startsWith('/')&&realpathSync(path)===path);
  const st=statSync(path);
  check(st.isFile()&&(st.mode&0o022)===0&&st.size<=512*1024*1024);
  const data=readFileSync(path);
  check(digest(data)===sha);
  return data;
}
