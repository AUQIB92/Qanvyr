from pathlib import Path
import sys, os, tempfile, subprocess, csv
os.chdir(Path(__file__).resolve().parents[2])
jar,fixtures,*cases=map(Path,sys.argv[1:])
assert jar.is_file() and cases
out=Path(tempfile.mkdtemp(dir=Path('runs').resolve(),prefix='providers-'))
print(out,flush=True)
jdk=Path(os.environ.get('JAVA_HOME','toolchain/jdk25/Contents/Home'))/'bin'
cp=f'{jar}:toolchain/besu/lib/*'
subprocess.run([jdk/'javac','-proc:none','-cp',cp,'-d',out/'common',
    'benchmarks/Execution.java','v3/StateConformance.java','benchmarks/alternatives/ProviderCheck.java'],check=True)
def run(provider,name,path,*args):
    return subprocess.check_output([jdk/'java','--enable-native-access=ALL-UNNAMED','-Xms512m','-Xmx512m','-cp',
        f'{out}/common:{cp}','org.hyperledger.besu.ethereum.core.encoding.'+name,path.resolve(),*args],text=True,env={**os.environ,"PQ_TX_PROVIDER":provider}).splitlines()
def check(p):
    if run(p,'ProviderCheck',fixtures)[-1]!=p: raise ValueError('provider mismatch')
    rows=[x for x in run(p,'StateConformance',fixtures) if 'PASS' in x]
    (out/(p+'.log')).write_text('\n'.join(rows))
    if not rows or 'Bonsai/Forest' not in rows[-1]: raise ValueError(rows)
    return rows
if check('BC')!=check('SUN'): raise ValueError('conformance mismatch')
roots={}
with (out/'execution.csv').open('w') as f:
    writer=csv.writer(f)
    writer.writerow('round,case,provider,rate,p50us,p95us,p99us,bytes,gas,root'.split(','))
    for i in range(4):
        for case in cases:
            for p in (['BC','SUN'] if i%2==0 else ['SUN','BC']):
                row,=[x.split('BENCH ',1)[1].split() for x in run(p,'Execution',case,'pq','1000') if 'BENCH ' in x]
                if roots.setdefault(case,row[4:])!=row[4:]: raise ValueError('execution mismatch')
                print(i,case,p,row[:4],flush=True)
                writer.writerow([i,case,p,*row])
                f.flush()
