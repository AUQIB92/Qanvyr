// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import io.netty.buffer.ByteBuf;
import io.netty.channel.*;
import java.io.IOException;
import java.nio.file.*;
import java.util.Arrays;
import java.util.concurrent.*;

/** Lab only. A fresh directory per node incarnation is supplied by the harness. */
final class RelayMetrics {
  static final RelayMetrics INSTANCE=create();
  private final Path dir;
  private final long[] totals=new long[7];

  private static RelayMetrics create(){
    String path=System.getenv("PQ_RELAY_METRICS_DIR");
    return path==null?null:new RelayMetrics(Path.of(path));
  }

  private RelayMetrics(Path path){
    dir=path;
    if(!Files.isDirectory(dir))throw new IllegalArgumentException("Missing relay metrics directory");
    var poller=Executors.newSingleThreadScheduledExecutor(r->{
      Thread t=new Thread(r,"relay-lab-snapshot");
      t.setDaemon(true);
      return t;
    });
    poller.scheduleWithFixedDelay(()->{
      try{
        if(Files.deleteIfExists(dir.resolve("request")))publish("snapshot");
      }catch(IOException e){throw new IllegalStateException(e);}
    },0,50,TimeUnit.MILLISECONDS);
    Runtime.getRuntime().addShutdownHook(new Thread(()->{
      try{publish("final");}catch(IOException e){System.err.println("Relay metrics snapshot failed");}
    }));
  }
  private void publish(String name)throws IOException{
    String data;
    synchronized(this){data=Arrays.toString(totals);}
    var runtime=Runtime.getRuntime();
    long cpu=ProcessHandle.current().info().totalCpuDuration().orElseThrow().toNanos();
    long heap=runtime.totalMemory()-runtime.freeMemory();
    Files.writeString(dir.resolve(name+".resources"),"["+cpu+","+heap+"]");
    Path tmp=dir.resolve(name+".tmp");
    Files.writeString(tmp,data);
    Files.move(tmp,dir.resolve(name),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
  }
  synchronized void frame(int raw,int stock,int sent,long nanos){
    totals[0]++;
    totals[1]+=raw;
    totals[2]+=stock;
    totals[3]+=sent;
    if(sent<stock)totals[4]++;
    totals[5]+=nanos;
  }
  private synchronized void sent(int bytes){totals[6]+=bytes;}
  void install(Channel ch){
    ch.pipeline().addLast(new ChannelOutboundHandlerAdapter(){
      @Override public void write(ChannelHandlerContext ctx,Object msg,ChannelPromise promise){
        if(msg instanceof ByteBuf b){
          int bytes=b.readableBytes();
          promise=promise.unvoid();
          promise.addListener(f->{if(f.isSuccess())sent(bytes);});
        }
        ctx.write(msg,promise);
      }
    });
  }
}
