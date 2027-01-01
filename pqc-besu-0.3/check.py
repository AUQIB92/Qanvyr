"""Check recorded RPC evidence without Java or network access."""
from pathlib import Path
import ast
p=Path(__file__).resolve().parent
rows=(p/'chain.log').read_text().splitlines()
assert len([r for r in rows if 'Invalid signature' in r])==36
assert len([r for r in rows if 'Nonce too low' in r])==3
receipts=[ast.literal_eval(r[8:]) for r in rows if r.startswith('receipt ')]
assert len(receipts)==3
for i,r in enumerate(receipts):
 v=p/'vectors'
 assert r['from'].lower()==(v/('sender'+str(i))).read_text().lower()
 assert r['status']=='0x1' and r['type']=='0x71'
 assert int(r['gasUsed'],16)==[59236,77424,114352][i]
 data=bytes.fromhex((v/('valid'+str(i))).read_text()[2:])
 assert data[0]==113 and len(data)==[3378,7925,17157][i]
 assert any(x.startswith('PASS '+str(i)+' gas ') for x in rows)
print('Recorded evidence consistent: 3 successful native receipts, 36 negative requests, 3 nonce rejections.')
