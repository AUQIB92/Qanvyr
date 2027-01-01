import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve,delimiter} from 'node:path';
import assert from 'node:assert/strict';
export function toolchain(local){
  const pin='fd5c6b04693880e79d4331ec2adc9e338b3d41fb';
  const source=resolve(local?'toolchain/source':'upstream'),dist=resolve(local?'toolchain/besu':source+'/build/install/besu');
  if(!local){
    const git=(...a)=>execFileSync('git',['-C',source,...a],{encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),pin);assert.equal(git('rev-parse','refs/tags/26.12.1^{commit}'),pin);assert.equal(git('status','--porcelain'),'');
  }
  const jdk=process.env.JAVA_HOME;if(!jdk)throw Error('Set JAVA_HOME to JDK 25');
  const java=jdk+'/bin/java',javac=jdk+'/bin/javac';
  assert.match(execFileSync(javac,['-version'],{encoding:'utf8'}),/javac 25(?:[.\s]|$)/);
  const stock=dist+'/bin/besu',version=execFileSync(stock,['--version'],{encoding:'utf8'});assert.match(version,/26\.12\.1/);
  return {pin,source,dist,stock,java,javac,version,provenance:local?'local release and source archive; provenance not independently verified':'pinned clean source checkout'};
}
export function compileV3(dir,chain,{privacy=false}={}){
  const extension=privacy?['privacy/ProtocolExtension.java','privacy/PrivateTransition.java','privacy/ZkTransition.java']:['v3/ProtocolExtension.java'];
  const work=dir+'/work',classes=work+'/classes';fs.mkdirSync(classes,{recursive:true});
  execFileSync('python3',[resolve('v3/patch.py')],{cwd:work,env:{...process.env,SRC:chain.source,PYTHONOPTIMIZE:''}});
  const patch=dir+'/besu.patch';const pinned=resolve('v3/besu.patch');
  assert.ok(fs.readFileSync(patch).equals(fs.readFileSync(pinned)),'v3 patch drift against pinned source');
  const cp=classes+delimiter+chain.dist+'/lib/*';
  execFileSync(chain.javac,['-proc:none','-cp',cp,'-d',classes,resolve('v3/NativePQ.java'),resolve('v3/TransactionVerifier.java'),...extension.map(f=>resolve(f)),...fs.readdirSync(work).filter(f=>f.endsWith('.java'))],{cwd:work,stdio:'inherit'});
  return {work,classes,cp};
}
