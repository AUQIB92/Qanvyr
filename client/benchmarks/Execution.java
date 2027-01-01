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


import org.hyperledger.besu.ethereum.mainnet.*;
import org.hyperledger.besu.ethereum.processing.TransactionProcessingResult;
import org.hyperledger.besu.ethereum.trie.common.GenesisWorldStateProvider;
import org.hyperledger.besu.ethereum.trie.pathbased.bonsai.code.BonsaiCodeCache;
import org.hyperledger.besu.ethereum.worldstate.DataStorageConfiguration;
import org.hyperledger.besu.evm.internal.EvmConfiguration;
import org.hyperledger.besu.evm.worldstate.WorldUpdater;
import org.hyperledger.besu.metrics.noop.NoOpMetricsSystem;
import org.hyperledger.besu.plugin.services.worldstate.MutableWorldState;

// Compiled once against stock Besu. Same class in both classpaths.
public final class Execution {
  public static void main(String[] args) throws Exception {
    Path dir=Path.of(args[0]);String mode=args[1];int warm=Integer.parseInt(args[2]);
    var raw=Files.readAllLines(dir.resolve(mode+".txt")).stream().map(Bytes::fromHexString).toList();
    int n=raw.size()-warm;
    var dest=Address.fromHexString("0x1111111111111111111111111111111111111111");
    var format=DataStorageConfiguration.DEFAULT_FOREST_CONFIG;
    var config=GenesisConfig.fromConfig(Files.readString(dir.resolve("genesis.json")));
    var schedule=MainnetProtocolSchedule.fromConfig(config.getConfigOptions(),false,EvmConfiguration.DEFAULT,
        MiningConfiguration.newDefault(),new BadBlockManager(),false,BalConfiguration.DISABLED,new NoOpMetricsSystem());
    var cache=new BonsaiCodeCache();
    var genesis=GenesisState.fromConfig(format,config,schedule,cache);

    var lat=new long[n];
    long gas=0,bytes=0,started=0;
    long duration=args.length>3?Long.parseLong(args[3])*1_000_000_000L:0;
    long begin=System.nanoTime();
    Hash expected=null;
    int cycles=0;
    do{
    gas=bytes=0;
    try(MutableWorldState world=GenesisWorldStateProvider.createGenesisWorldState(format,cache)){
      genesis.writeStateTo(world);
      var params=ImmutableTransactionValidationParams.builder().build();
      for(int i=0;i<raw.size();i+=100){
        if(i==warm)started=System.nanoTime();
        int h=i/100+1;
        var header=BlockHeaderBuilder.fromHeader(genesis.getBlock().getHeader()).number(h).timestamp(2L*h).buildProcessableBlockHeader();
        var processor=schedule.getByBlockHeader(header).getTransactionProcessor();
        for(int j=i;j<i+100;j++){
          long start=System.nanoTime();
          var tx=TransactionDecoder.decodeOpaqueBytes(raw.get(j),EncodingContext.BLOCK_BODY);
          var update=world.updater();
          var res=processor.processTransaction(update,header,tx,Address.ZERO,(frame,k)->Hash.ZERO,params,Wei.ZERO);
          if(!res.isSuccessful())throw new AssertionError(j+" "+res.getValidationResult());
          update.commit();
          if(j>=warm){
            lat[j-warm]=System.nanoTime()-start;
            gas+=tx.getGasLimit()-res.getGasRemaining();bytes+=raw.get(j).size();
          }
        }
        world.persist(null);
      }
      long elapsed=System.nanoTime()-started;
      var token=dir.resolve(mode+".token");
      if(Files.exists(token)){
        var parts=Files.readString(token).split(" ");
        var actual=world.get(Address.fromHexString(parts[0])).getStorageValue(UInt256.fromBytes(Bytes.fromHexString(parts[1])));
        if(!actual.equals(UInt256.valueOf(raw.size()-(parts.length>2?Integer.parseInt(parts[2]):4))))throw new AssertionError("wrong token balance");
      }else if(!world.get(dest).getBalance().equals(Wei.of(raw.size())))throw new AssertionError("wrong balance");
      if(expected==null)expected=world.rootHash();
      if(!expected.equals(world.rootHash()))throw new AssertionError("replay root drift");
      Arrays.sort(lat);
      System.out.printf(Locale.ROOT,"BENCH %.3f %.3f %.3f %.3f %.3f %d %s%n",
         n*1e9/elapsed,lat[n/2]/1e3,lat[(n*95)/100]/1e3,lat[(n*99)/100]/1e3,
         (double)bytes/n,gas/n,world.rootHash().toHexString());
    }
    cycles++;
    }while(System.nanoTime()-begin<duration);
    if(duration>0)System.out.printf(Locale.ROOT,"SOAK %d %.3f%n",cycles,(System.nanoTime()-begin)/1e9);
  }
}
