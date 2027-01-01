// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import java.nio.file.*;
import java.util.*;
import org.apache.tuweni.bytes.*;
import org.apache.tuweni.units.bigints.UInt256;
import org.hyperledger.besu.config.GenesisConfig;
import org.hyperledger.besu.datatypes.*;
import org.hyperledger.besu.ethereum.chain.*;
import org.hyperledger.besu.ethereum.core.*;
import org.hyperledger.besu.ethereum.core.Transaction;
import org.hyperledger.besu.ethereum.api.jsonrpc.internal.results.TransactionBaseResult;

import org.hyperledger.besu.ethereum.mainnet.*;
import org.hyperledger.besu.ethereum.processing.TransactionProcessingResult;
import org.hyperledger.besu.ethereum.trie.common.GenesisWorldStateProvider;
import org.hyperledger.besu.ethereum.trie.pathbased.bonsai.code.BonsaiCodeCache;
import org.hyperledger.besu.ethereum.worldstate.DataStorageConfiguration;
import org.hyperledger.besu.evm.internal.EvmConfiguration;
import org.hyperledger.besu.evm.worldstate.WorldUpdater;
import org.hyperledger.besu.metrics.noop.NoOpMetricsSystem;
import org.hyperledger.besu.plugin.services.worldstate.MutableWorldState;

/** Runs real MainnetTransactionProcessor against persisted Forest Merkle Patricia state, twice. */
public final class StateConformance {
  static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);}
  static UInt256 u(long n){return UInt256.valueOf(n);}
  static List<Hash> run(Path dir,boolean report,DataStorageConfiguration format)throws Exception{
    var config=GenesisConfig.fromConfig(Files.readString(dir.resolve("genesis.json")));
    var schedule=MainnetProtocolSchedule.fromConfig(config.getConfigOptions(),false,EvmConfiguration.DEFAULT,
        MiningConfiguration.newDefault(),new BadBlockManager(),false,BalConfiguration.DISABLED,new NoOpMetricsSystem());
    var cache=new BonsaiCodeCache();
    var genesis=GenesisState.fromConfig(format,config,schedule,cache);
    String[] identities=Files.readString(dir.resolve("addresses.tsv")).trim().split("\\t");
    Address sender=Address.fromHexString(identities[0]), other=Address.fromHexString(identities[1]), contract=Address.fromHexString(identities[2]);
    Bytes firstKey=Bytes.fromHexString(identities[3]),newKey=Bytes.fromHexString(identities[4]);
    List<Hash> roots=new ArrayList<>();
    try(MutableWorldState world=GenesisWorldStateProvider.createGenesisWorldState(format,cache)){
      genesis.writeStateTo(world);check(world.rootHash().equals(genesis.getBlock().getHeader().getStateRoot()),"genesis root");
      roots.add(world.rootHash());
      for(String row:Files.readAllLines(dir.resolve("fixtures.tsv"))){
        String[] fields=row.split("\\t");String label=fields[0],expected=fields[1];long height=Long.parseLong(fields[2]);
        Bytes raw=Bytes.fromHexString(fields[3]);Transaction tx;
        try{tx=TransactionDecoder.decodeOpaqueBytes(raw,EncodingContext.BLOCK_BODY);}catch(RuntimeException ex){
          check(expected.equals("malformed"),label+" decode: "+ex);if(report)System.out.println(label+" PASS decoder rejection");continue;
        }
        check(!expected.equals("malformed"),label+" accepted malformed");
        check(TransactionEncoder.encodeOpaqueBytes(tx.detachedCopy(),EncodingContext.BLOCK_BODY).equals(raw),label+" detached codec");
        if(tx.getType()==TransactionType.PQ){
          var rpc=new TransactionBaseResult(tx);
          check(rpc.getR()==null&&rpc.getS()==null&&rpc.getYParity()==null&&rpc.getV()==null,label+" misleading legacy proof");
          check("0x72".equals(rpc.getType())&&rpc.getPqKeyVersion().equals(NativePQ.keyVersion(tx))&&rpc.getPqOperation().equals(NativePQ.operation(tx)),label+" PQ RPC metadata");
        }
        if(expected.equals("future")){check(NativePQ.verify(tx)&&NativePQ.stateValid(tx,world),label+" pre-rotation binding");}
        var header=BlockHeaderBuilder.fromHeader(genesis.getBlock().getHeader()).number(height).timestamp(2*height).buildProcessableBlockHeader();
        var processor=schedule.getByBlockHeader(header).getTransactionProcessor();
        var before=world.rootHash();WorldUpdater update=world.updater();
        TransactionProcessingResult result=processor.processTransaction(update,header,tx,Address.ZERO,(frame,n)->Hash.ZERO,ImmutableTransactionValidationParams.builder().build(),Wei.ZERO);
        if(expected.equals("valid")){
          check(result.isSuccessful(),label+" execution failed: "+result.getValidationResult());update.commit();world.persist(null);
          check(!world.rootHash().equals(before),label+" unchanged state root");
        }else{
          check(result.isInvalid(),label+" expected invalid: "+result.getValidationResult());update.revert();world.persist(null);
          check(world.rootHash().equals(before),label+" invalid transaction changed root");
          if(label.equals("stale-after-rotation"))check(!NativePQ.stateValid(tx,world),label+" pool binding");
        }
        var reg=world.get(NativePQ.REGISTRY);check(reg.getCode().equals(Bytes.of(0))&&reg.getNonce()==1,label+" registry protection");
        if(label.equals("call-before-rotation")||label.equals("new-key-call")){
          var account=world.get(contract);var holder=UInt256.fromBytes(Bytes32.leftPad(sender.getBytes()));
          check(account.getStorageValue(u(0)).equals(holder)&&account.getStorageValue(u(1)).equals(holder),label+" CALLER/ORIGIN");
          check(account.getStorageValue(u(2)).equals(u(label.equals("new-key-call")?2:1)),label+" counter");
        }
        if(label.equals("zk-transfer")){
          Bytes data=tx.getPayload(),id=data.slice(0,32);
          check(reg.getStorageValue(NativePQ.slot("private/root",id)).equals(UInt256.fromBytes(data.slice(64,32))),"ZK root");
          check(reg.getStorageValue(NativePQ.slot("private/record",id)).equals(UInt256.fromBytes(data.slice(96,32))),"ZK receipt");
          check(reg.getStorageValue(NativePQ.slot("private/seq",id)).equals(u(1)),"ZK sequence");
          check(!NativePQ.stateValid(tx,world),"ZK replay binding");
        }
        if(label.equals("rotation")){
          Bytes a=sender.getBytes();check(reg.getStorageValue(NativePQ.slot("version",a)).equals(u(2)),"version");
          check(reg.getStorageValue(NativePQ.slot("commitment",a)).equals(NativePQ.commitment(newKey)),"commitment");
          check(reg.getStorageValue(NativePQ.slot("height",a)).equals(u(3)),"activation height");
          check(reg.getStorageValue(NativePQ.slot("used",NativePQ.commitment(firstKey))).equals(u(1)),"old key history");
          check(world.get(sender).getNonce()==3,"rotation nonce continuity");
        }
        if(label.equals("enroll"))check(reg.getStorageValue(NativePQ.slot("version",other.getBytes())).equals(u(1)),"enrolment version");
        roots.add(world.rootHash());if(report)System.out.println(label+" PASS root="+world.rootHash().toHexString());
      }
    }
    return roots;
  }
  public static void main(String[] args)throws Exception{
    Path dir=Path.of(args[0]);List<Hash> first=run(dir,true,DataStorageConfiguration.DEFAULT_FOREST_CONFIG), second=run(dir,false,DataStorageConfiguration.DEFAULT_FOREST_CONFIG);
    check(first.equals(second),"historical replay root mismatch");
    System.out.println("PASS independent historical execution replay: "+first.size()+" matching root checkpoints");
    List<Hash> bonsai=run(dir,false,DataStorageConfiguration.DEFAULT_BONSAI_CONFIG);
    check(first.equals(bonsai),"Bonsai/Forest replay root mismatch");
    System.out.println("PASS Bonsai/Forest state root equivalence: "+first.size()+" matching root checkpoints");
  }
}
