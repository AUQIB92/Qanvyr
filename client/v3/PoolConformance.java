// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;
import java.nio.file.*;
import java.util.*;
import org.apache.tuweni.bytes.Bytes;
import org.hyperledger.besu.ethereum.core.*;
import org.hyperledger.besu.ethereum.mainnet.ProtocolSchedule;
import org.hyperledger.besu.ethereum.ProtocolContext;
import org.hyperledger.besu.ethereum.eth.manager.EthScheduler;
import org.hyperledger.besu.ethereum.eth.transactions.*;
import org.hyperledger.besu.ethereum.rlp.RLP;
import org.hyperledger.besu.metrics.noop.NoOpMetricsSystem;

/** Uses Besu's real layered pool. No RPC, peer transport or async block event test. */
public class PoolConformance {
  static void check(boolean b,String s){if(!b)throw new AssertionError(s);}
  static void run(Path dir)throws Exception{
    var chain=BlockReplay.chain(dir);var lines=Files.readAllLines(dir.resolve("historical-blocks.rlp.txt"));
    var metrics=new NoOpMetricsSystem();var scheduler=new EthScheduler(1,1,1,metrics);
    try{
      var factory=TransactionPoolFactory.class.getDeclaredMethod("createLayeredPendingTransactions",ProtocolSchedule.class,ProtocolContext.class,EthScheduler.class,TransactionPoolMetrics.class,TransactionPoolConfiguration.class,boolean.class,BlobCache.class,MiningConfiguration.class,TransactionEventNotifier.Emitter.class);
      factory.setAccessible(true);
      var pool=(PendingTransactions)factory.invoke(null,chain.schedule(),chain.context(),scheduler,new TransactionPoolMetrics(metrics),TransactionPoolConfiguration.DEFAULT,true,new BlobCache(),MiningConfiguration.newDefault(),new TransactionEventNotifier(scheduler).newEmitter());
      var txLines=Files.readAllLines(dir.resolve("pool-fixtures.tsv"));
      var stale=TransactionDecoder.decodeOpaqueBytes(Bytes.fromHexString(txLines.get(0)),EncodingContext.BLOCK_BODY);
      var current=TransactionDecoder.decodeOpaqueBytes(Bytes.fromHexString(txLines.get(1)),EncodingContext.BLOCK_BODY);
      for(int i=0;i<3;i++){
        var block=Block.readFrom(RLP.input(Bytes.fromHexString(lines.get(i))),chain.functions());
        try(var state=BlockReplay.prestate(chain)){
          var out=BlockReplay.process(chain,state,block,true);check(out.isSuccessful(),"pool chain block");
          chain.blockchain().appendBlock(block,out.getYield().orElseThrow().getReceipts());
          if(i==1){
            check(NativePQ.stateValid(stale,state),"stale before rotation");
            var result=pool.addTransaction(PendingTransaction.newPendingTransaction(stale,true,false,(byte)0),Optional.of(state.get(stale.getSender())));
            check(result.isSuccess()&&pool.containsTransaction(stale),"actual layered queue admission: "+result);
          }
          if(i==2){
            // Match the event's manageBlockAdded -> revalidation order.
            pool.manageBlockAdded(block.getHeader(),block.getBody().getTransactions(),List.of(),chain.schedule().getByBlockHeader(block.getHeader()).getFeeMarket());
            check(!NativePQ.stateValid(stale,state),"stale after rotation");
            check(pool.containsTransaction(stale),"future nonce remained until PQ-specific purge");
            check(TransactionPool.revalidatePendingPqBindings(pool,state)==1&&!pool.containsTransaction(stale),"actual stale entry purged");
            var add=pool.addTransaction(PendingTransaction.newPendingTransaction(current,true,false,(byte)0),Optional.of(state.get(current.getSender())));
            check(add.isSuccess(),"new version queue admission: "+add);
            check(TransactionPool.revalidatePendingPqBindings(pool,state)==0&&pool.containsTransaction(current),"valid current queue retained");
          }
        }
      }
      System.out.println("PASS actual layered transaction pool: stale version rejected and new version retained");
    }finally{scheduler.stop();scheduler.awaitStop();}
  }
}
