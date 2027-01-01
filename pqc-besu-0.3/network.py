import json,os,subprocess,time,urllib.request,tempfile
from pathlib import Path
os.chdir(Path(__file__).resolve().parent/'work')
besu=Path(os.environ['BESU'])/'bin'
senders=[Path("sender"+str(i)).read_text() for i in range(3)]
genesis=dict(config=dict(chainId=73991,berlinBlock=0,londonBlock=0,qbft=dict(blockperiodseconds=2,epochlength=30000,requesttimeoutseconds=5)),nonce='0x0',timestamp='0x0',gasLimit='0x1c9c380',difficulty='0x1',mixHash='0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365',coinbase='0x'+'00'*20,alloc={sender:{'balance':'0x1000000000000000000'} for sender in senders})
config=dict(genesis=genesis,blockchain={'nodes':{'generate':True,'count':4}})
base=Path(tempfile.mkdtemp(dir=Path.cwd()))
(base/'config.json').write_text(json.dumps(config))
subprocess.run([besu/'besu','operator','generate-blockchain-config','--config-file='+str(base/'config.json'),'--to='+str(base/'chain')],check=True)
keys=sorted((base/'chain/keys').glob('*/key.priv'))
assert len(keys)==4
urls=['enode://'+k.with_suffix('.pub').read_text().strip().removeprefix('0x')+'@127.0.0.1:'+str(31600+i) for i,k in enumerate(keys)]
def rpc(i,m,*a):
 data=json.dumps(dict(jsonrpc='2.0',id=1,method=m,params=a)).encode()
 return json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:'+str(18600+i),data,{'Content-Type':'application/json'}),timeout=4))
nodes=[]
def wait(fn):
 for _ in range(120):
  if any(n.poll()!=None for n in nodes): raise Exception('node stopped')
  try:
   if fn():return
  except OSError:pass
  time.sleep(1)
 raise Exception('timeout')
try:
 for i,k in enumerate(keys):
  data=base/str(i);data.mkdir()
  (data/'static-nodes.json').write_text(json.dumps([u for u in urls if u!=urls[i]]))
  args=['--data-path='+str(data),'--genesis-file='+str(base/'chain/genesis.json'),'--node-private-key-file='+str(k),'--p2p-host=127.0.0.1','--p2p-interface=127.0.0.1','--p2p-port='+str(31600+i),'--discovery-enabled=false','--rpc-http-enabled','--rpc-http-host=127.0.0.1','--rpc-http-port='+str(18600+i),'--rpc-http-api=ETH,NET,WEB3','--min-gas-price=0']
  nodes.append(subprocess.Popen([besu/"besu-lab"]+args,stdout=open(f'node{i}.log','w'),stderr=subprocess.STDOUT,env=dict(os.environ,BESU_OPTS='-Xmx384m -XX:ActiveProcessorCount=2')))
 wait(lambda:all(int(rpc(i,'eth_blockNumber')['result'],16)>0 for i in range(4)))
 print('four validators producing blocks',flush=True)
 for j,sender in enumerate(senders):
  for name in ('bad','short','altered'):
   for i in range(4):
    r=rpc(i,'eth_sendRawTransaction',Path(name+str(j)).read_text())
    print(i,name,j,r)
    assert r['error']['message']=='Invalid signature'
  raw=Path('valid'+str(j)).read_text()
  r=rpc(0,'eth_sendRawTransaction',raw)
  print('submit',j,r)
  h=r['result']
  wait(lambda:all(rpc(i,'eth_getTransactionReceipt',h).get('result') for i in range(4)))
  receipts=[rpc(i,'eth_getTransactionReceipt',h)['result'] for i in range(4)]
  assert len({r['blockHash'] for r in receipts})==1 and all(r['status']=='0x1' for r in receipts)
  assert all(r['type']=='0x71' and r['from'].lower()==sender.lower() for r in receipts)
  for i in range(4):
   assert int(rpc(i,'eth_getBalance','0x'+'11'*20,'latest')['result'],16)==125*(j+1)
   assert int(rpc(i,'eth_getTransactionCount',sender,'latest')['result'],16)==1
  print('receipt',receipts[0])
  replay=rpc(0,'eth_sendRawTransaction',raw)
  print('replay',replay)
  assert replay['error']['message']=='Nonce too low'
  print('PASS',j,'gas',int(receipts[0]['gasUsed'],16),'balance',125*(j+1))
finally:
 for n in nodes:n.terminate()
 for n in nodes:
  try:n.wait(10)
  except subprocess.TimeoutExpired:n.kill()
