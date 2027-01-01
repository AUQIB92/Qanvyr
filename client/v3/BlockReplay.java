// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import java.nio.file.*;
import java.util.*;
import java.util.function.Function;
import org.apache.tuweni.bytes.*;
import org.apache.tuweni.units.bigints.UInt256;
import org.hyperledger.besu.config.GenesisConfig;
import org.hyperledger.besu.datatypes.*;
import org.hyperledger.besu.ethereum.*;
import org.hyperledger.besu.ethereum.chain.*;
import org.hyperledger.besu.ethereum.core.*;
import org.hyperledger.besu.ethereum.core.Transaction;
import org.hyperledger.besu.ethereum.mainnet.*;
import org.hyperledger.besu.ethereum.rlp.RLP;
import org.hyperledger.besu.ethereum.storage.keyvalue.*;
import org.hyperledger.besu.ethereum.trie.forest.ForestWorldStateArchive;
import org.hyperledger.besu.ethereum.trie.common.PatriciaTrieAccountValue;
import org.hyperledger.besu.ethereum.trie.patricia.StoredMerklePatriciaTrie;
import org.hyperledger.besu.ethereum.trie.forest.storage.ForestWorldStateKeyValueStorage;
import org.hyperledger.besu.ethereum.trie.pathbased.bonsai.code.BonsaiCodeCache;
import org.hyperledger.besu.ethereum.worldstate.*;
import org.hyperledger.besu.evm.internal.EvmConfiguration;
import org.hyperledger.besu.metrics.noop.NoOpMetricsSystem;
import org.hyperledger.besu.services.kvstore.InMemoryKeyValueStorage;
import org.hyperledger.besu.plugin.services.worldstate.MutableWorldState;

/** Historical execution of real RLP block bodies and receipt/state roots; no QBFT header validation. */
public final class BlockReplay {
  static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);}
  record Chain(ProtocolSchedule schedule,BlockHeaderFunctions functions,MutableBlockchain blockchain,ForestWorldStateArchive archive,ProtocolContext context){}
  static Chain chain(Path dir)throws Exception{
    var config=GenesisConfig.fromConfig(Files.readString(dir.resolve("genesis.json")));var metrics=new NoOpMetricsSystem();
    var schedule=MainnetProtocolSchedule.fromConfig(config.getConfigOptions(),false,EvmConfiguration.DEFAULT,
        MiningConfiguration.newDefault(),new BadBlockManager(),false,BalConfiguration.DISABLED,metrics);
    var funcs=ScheduleBasedBlockHeaderFunctions.create(schedule);
    var genesis=GenesisState.fromConfig(DataStorageConfiguration.DEFAULT_FOREST_CONFIG,config,schedule,new BonsaiCodeCache());
    var storage=new ForestWorldStateKeyValueStorage(new InMemoryKeyValueStorage());
    var archive=new ForestWorldStateArchive(new WorldStateStorageCoordinator(storage),new WorldStatePreimageKeyValueStorage(new InMemoryKeyValueStorage()),EvmConfiguration.DEFAULT);
    try(var world=archive.getWorldState()){genesis.writeStateTo(world);}
    var chainStorage=new KeyValueStoragePrefixedKeyBlockchainStorage(new InMemoryKeyValueStorage(),new VariablesKeyValueStorage(new InMemoryKeyValueStorage()),funcs,schedule,false);
    var blockchain=DefaultBlockchain.createMutable(genesis.getBlock(),chainStorage,metrics,10);
    var context=new ProtocolContext.Builder().withBlockchain(blockchain).withWorldStateArchive(archive).build();
    return new Chain(schedule,funcs,blockchain,archive,context);
  }
  static BlockHeaderBuilder header(Chain c,List<Transaction> txs){
    var p=c.blockchain.getChainHeadHeader();
    return BlockHeaderBuilder.fromHeader(p).blockHeaderFunctions(c.functions).number(p.getNumber()+1).timestamp(p.getTimestamp()+2)
        .parentHash(p.getHash()).transactionsRoot(BodyValidation.transactionsRoot(txs)).gasUsed(0).receiptsRoot(Hash.EMPTY_TRIE_HASH).logsBloom(LogsBloomFilter.empty());
  }
  static BlockProcessingResult process(Chain c,MutableWorldState state,Block block,boolean checkOutput){
    var b=BlockExecutionContext.builder().protocolContext(c.context).worldState(state).block(block).blockAccessList(Optional.empty());
    if(checkOutput)b.outputValidator((receipts,gas)->gas==block.getHeader().getGasUsed()&&BodyValidation.receiptsRoot(receipts).equals(block.getHeader().getReceiptsRoot())&&BodyValidation.logsBloom(receipts).equals(block.getHeader().getLogsBloom()));
    return c.schedule.getByBlockHeader(block.getHeader()).getBlockProcessor().processBlock(b.build());
  }
  static MutableWorldState prestate(Chain c){return c.archive.getWorldState(WorldStateQueryParams.withBlockHeaderAndNoUpdateNodeHead(c.blockchain.getChainHeadHeader())).orElseThrow();}
  static void make(Path dir,Chain c,int target)throws Exception{
    Map<Long,List<Transaction>> groups=new TreeMap<>();
    for(String row:Files.readAllLines(dir.resolve("fixtures.tsv"))){String[] f=row.split("\\t");if(f[1].equals("valid"))groups.computeIfAbsent(Long.parseLong(f[2]),k->new ArrayList<>()).add(TransactionDecoder.decodeOpaqueBytes(Bytes.fromHexString(f[3]),EncodingContext.BLOCK_BODY));}
    if(Files.exists(dir.resolve("long-fixtures.tsv")))for(String row:Files.readAllLines(dir.resolve("long-fixtures.tsv"))){String[] f=row.split("\\t");groups.computeIfAbsent(Long.parseLong(f[2]),k->new ArrayList<>()).add(TransactionDecoder.decodeOpaqueBytes(Bytes.fromHexString(f[3]),EncodingContext.BLOCK_BODY));}
    List<String> bytes=new ArrayList<>();
    for(long height=1;height<=target;height++){
      var txs=groups.getOrDefault(height,List.of());var builder=header(c,txs);var provisional=new Block(builder.buildBlockHeader(),new BlockBody(txs,List.of()));
      check(provisional.getHeader().getNumber()==height,"height");
      try(var state=prestate(c)){
        var out=process(c,state,provisional,false);check(out.isSuccessful(),"block execution failed: "+out);var r=out.getYield().orElseThrow().getReceipts();
        long gas=r.isEmpty()?0:r.getLast().getCumulativeGasUsed();
        var finalized=new Block(builder.gasUsed(gas).stateRoot(state.rootHash()).receiptsRoot(BodyValidation.receiptsRoot(r)).logsBloom(BodyValidation.logsBloom(r)).buildBlockHeader(),provisional.getBody());
        c.blockchain.appendBlock(finalized,r);bytes.add(finalized.toRlp().toHexString());
      }
    }
    Files.write(dir.resolve("historical-blocks.rlp.txt"),bytes);
  }
  static void replay(Path dir,Chain c,int target)throws Exception{
    int count=0;BlockHeader preRotation=null,postRotation=null;
    for(String encoded:Files.readAllLines(dir.resolve("historical-blocks.rlp.txt"))){
      Block block=Block.readFrom(RLP.input(Bytes.fromHexString(encoded)),c.functions);var h=block.getHeader();
      check(block.toRlp().toHexString().equals(encoded),"canonical block RLP");
      check(h.getParentHash().equals(c.blockchain.getChainHeadHash())&&h.getNumber()==c.blockchain.getChainHeadHeader().getNumber()+1,"block link");
      check(BodyValidation.transactionsRoot(block.getBody().getTransactions()).equals(h.getTransactionsRoot()),"transactions root");
      try(var state=prestate(c)){
        var out=process(c,state,block,true);check(out.isSuccessful(),"replayed block failed: "+out);check(state.rootHash().equals(h.getStateRoot()),"state root mismatch");
        var r=out.getYield().orElseThrow().getReceipts();c.blockchain.appendBlock(block,r);
      }
      if(h.getNumber()==2)preRotation=h;if(h.getNumber()==3)postRotation=h;
      if(h.getNumber()<=5||h.getNumber()%1000==0||h.getNumber()==target)System.out.println("historical block "+h.getNumber()+" PASS hash="+h.getHash().toHexString()+" root="+h.getStateRoot().toHexString());count++;
    }
    check(count==target&&preRotation!=null&&postRotation!=null,"historical block count");
    String[] identities=Files.readString(dir.resolve("addresses.tsv")).trim().split("\\t");var sender=Address.fromHexString(identities[0]);
    var versionSlot=NativePQ.slot("version",sender.getBytes());var commitmentSlot=NativePQ.slot("commitment",sender.getBytes());
    // Retrieve old and new bindings by their historical authenticated roots after all blocks are appended.
    for(var h:List.of(preRotation,postRotation)){
      int expected=h.getNumber()==2?1:2;var proof=c.archive.getAccountProof(h,NativePQ.REGISTRY,List.of(versionSlot,commitmentSlot),Function.identity()).orElseThrow();
      check(proof.getStorageValue(versionSlot).equals(UInt256.valueOf(expected)),"historical version proof value");
      check(proof.getStorageValue(commitmentSlot).equals(NativePQ.commitment(Bytes.fromHexString(identities[expected==1?3:4]))),"historical key proof value");
      check(!proof.getAccountProof().isEmpty()&&Hash.hash(proof.getAccountProof().getFirst()).equals(h.getStateRoot()),"account proof root");
      check(!proof.getStorageProof(versionSlot).isEmpty()&&!proof.getStorageProof(commitmentSlot).isEmpty(),"storage proof missing");
      var accountValue=PatriciaTrieAccountValue.readFrom(RLP.input(fromProof(h.getStateRoot(),NativePQ.REGISTRY.addressHash().getBytes(),proof.getAccountProof())));
      check(accountValue.getNonce()==1&&accountValue.getCodeHash().equals(Hash.hash(Bytes.of(0))),"registry account proof metadata");
      var verifiedVersion=RLP.input(fromProof(accountValue.getStorageRoot(),Hash.hash(versionSlot).getBytes(),proof.getStorageProof(versionSlot))).readUInt256Scalar();
      var verifiedCommitment=RLP.input(fromProof(accountValue.getStorageRoot(),Hash.hash(commitmentSlot).getBytes(),proof.getStorageProof(commitmentSlot))).readUInt256Scalar();
      check(verifiedVersion.equals(UInt256.valueOf(expected))&&verifiedCommitment.equals(proof.getStorageValue(commitmentSlot)),"independent proof-node-only validation");
      var tampered=new ArrayList<>(proof.getAccountProof());tampered.removeFirst();boolean rejected=false;
      try{fromProof(h.getStateRoot(),NativePQ.REGISTRY.addressHash().getBytes(),tampered);}catch(RuntimeException ex){rejected=true;}
      check(rejected,"tampered proof accepted");
      System.out.println("historical registry proof at block "+h.getNumber()+" PASS version="+expected);
    }
    // Attempt a block with a perfectly signed but stale-key transaction after rotation.
    String raw=Files.readAllLines(dir.resolve("fixtures.tsv")).stream().filter(s->s.startsWith("stale-after-rotation\t")).findFirst().orElseThrow().split("\\t")[3];
    var tx=TransactionDecoder.decodeOpaqueBytes(Bytes.fromHexString(raw),EncodingContext.BLOCK_BODY);var bad=new Block(header(c,List.of(tx)).buildBlockHeader(),new BlockBody(List.of(tx),List.of()));
    try(var state=prestate(c)){var before=state.rootHash();var out=process(c,state,bad,false);check(!out.isSuccessful(),"stale-key block accepted");check(state.rootHash().equals(before),"invalid block changed root");}
    System.out.println("PASS stale-key block rejection; "+count+" serialized blocks replayed with transaction, receipt and state roots");
  }
  // Reconstruct a trie from proof nodes alone; lookup is anchored to the supplied root, without archive access.
  static Bytes fromProof(Hash root,Bytes key,List<Bytes> nodes){
    Map<Bytes32,Bytes> known=new HashMap<>();for(Bytes n:nodes)known.put(Bytes32.wrap(Hash.hash(n).getBytes()),n);
    var trie=new StoredMerklePatriciaTrie<Bytes,Bytes>((location,hash)->Optional.ofNullable(known.get(hash)),Bytes32.wrap(root.getBytes()),Function.identity(),Function.identity());
    return trie.get(key).orElseThrow();
  }
  public static void main(String[] args)throws Exception{Path dir=Path.of(args[0]);int target=Integer.parseInt(args[1]);check(target>=5&&target<=10000,"target bound");make(dir,chain(dir),target);replay(dir,chain(dir),target);PoolConformance.run(dir);}
}
