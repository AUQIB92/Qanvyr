# SPDX-License-Identifier: Apache-2.0
"""Generate a strict, isolated QBFT-only overlay against the selected Besu sources."""
import sys, subprocess, os, re, shutil
from pathlib import Path
here=Path(__file__).resolve().parent
src,dist,out=map(lambda p:Path(p).resolve(),sys.argv[1:])
out.mkdir(exist_ok=True,parents=True)
gen=out/'pq-src'
gen.mkdir(exist_ok=True)
def edit(name,*changes):
    base=src/('ethereum/p2p' if name=='SnappyCompressor' or 'Handshake' in name or 'Netty' in name else 'consensus')
    files=[p for p in base.rglob(name+'.java') if '/src/main/' in str(p) and '/ibft' not in str(p)]
    if len(files)!=1: raise ValueError(files)
    s=files[0].read_text()
    for a,b in changes:
        if s.count(a)!=1: raise ValueError((name,a))
        s=s.replace(a,b)
    s=s.replace('org.hyperledger.besu.crypto.SECPSignature','org.hyperledger.besu.pq.PqSeal').replace('SECPSignature','PqSeal')
    s=s.replace('SignatureAlgorithmFactory.getInstance()::decodeSignature','PqSeal::decode')
    (gen/files[0].name).write_text(s)
edit('SignedData',('return new SignedData<>(payload, Util.signatureToAddress(signature, msgHash), signature);',
    'return new SignedData<>(payload, signature.author(payload), signature);'),
    ('''    if (!(signature.getS().compareTo(HALF_CURVE_ORDER) <= 0)) {
      throw new IllegalArgumentException("Signature is invalid");
    }''',''))
edit('MessageFactory',('nodeKey.sign(Bytes32.wrap(payload.hashForSignature().getBytes()))','PqSeal.sign(payload)'))
edit('QbftRound',('nodeKey.sign(Bytes32.wrap(commitHash.getBytes()))','PqSeal.commit(getRoundIdentifier(), commitHash)'))
edit('CommitValidator',('Util.signatureToAddress(payload.getCommitSeal(), expectedCommitDigest)',
    'payload.getCommitSeal().committer(targetRound.getSequenceNumber(), targetRound.getRoundNumber(), expectedCommitDigest)'))
for n in ['BftBlockInterface','BftBlockHashing']:
    edit(n,('Util.signatureToAddress(p, committerHash)','p.committer(header.getNumber(), bftExtraData.getRound(), committerHash)'))
edit('QbftExtraDataCodec',('SignatureAlgorithmFactory.getInstance().decodeSignature(rlp.readBytes()))','PqSeal.decode(rlp.readBytes()), 4)'),
     ('rlpInput.leaveListLenient();','rlpInput.leaveList();\n    if (vote.isPresent() || round < 0) throw new IllegalArgumentException("Fixed PQ committee");'))
for n in ['BftExtraData','BftHelpers','BftMessage','CommitPayload','Commit','RoundState','QbftBlockCreator','QbftBlockCreatorAdaptor','QbftMessageTransmitter']:
    edit(n)
edit('SnappyCompressor',('return Snappy.compress(uncompressed);','return org.hyperledger.besu.pq.AdaptiveRelay.compress(uncompressed);'))
gate='org.hyperledger.besu.pq.PeerGate'
forbidden='ch.pipeline().addLast('
edit('NettyConnectionInitializer',('this.nodeKey = nodeKey;', 'this.nodeKey = nodeKey; '+gate+'.requireNode(nodeKey.getPublicKey().getEncodedBytes());'),*( (forbidden+d+'Handler(',gate+'.install(ch, '+arg+');\n        '+forbidden+d+'Handler(') for d,arg in [('outbound','peer.getId()'),('inbound','null')]))
edit('AbstractHandshakeHandler',('if (!localNode.isReady()) {','if (!'+gate+'.matches(ctx, nodeId)) { ctx.close(); return; }\n      if (!localNode.isReady()) {'))
shutil.copy(here/'PqValidatorSignature.java',gen)
args=[os.environ['JAVA_HOME']+'/bin/javac','-proc:none','-cp',str(out)+os.pathsep+str(dist/'lib/*'),'-d',str(out)]
subprocess.run(args+list(gen.glob('*.java'))+[here/'RelayMetrics.java',here/'AdaptiveRelay.java',here/'PqSeal.java',here/'PeerGate.java',here/'VoteStore.java'],check=True)
