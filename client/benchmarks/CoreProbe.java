// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import io.netty.buffer.*;
import io.netty.channel.*;
import io.netty.channel.embedded.EmbeddedChannel;
import java.io.*;
import java.util.*;
import org.apache.tuweni.bytes.Bytes;
import org.hyperledger.besu.datatypes.Hash;
import org.hyperledger.besu.consensus.common.bft.ConsensusRoundIdentifier;

public final class CoreProbe {
  static void require(boolean ok){if(!ok)throw new AssertionError();}
  static void deny(Runnable action) {
    try {action.run();}catch(IllegalStateException expected){return;}
    throw new AssertionError("Expected signer refusal");
  }
  static void votes(){
    var round=new ConsensusRoundIdentifier(10,1);
    var payload=Hash.hash(Bytes.of(42));
    if(PqSeal.voteKey==null){
      deny(()->PqSeal.commit(round,payload));
      System.out.println("OBSERVER PASS");
      return;
    }
    var seal=PqSeal.commit(round,payload);
    require(PqSeal.self.address().equals(seal.committer(10,1,payload)));
    require(seal.committer(11,1,payload)==null && seal.committer(10,2,payload)==null);
    require(seal.committer(10,1,Hash.ZERO)==null);
    require(seal.equals(PqSeal.commit(round,payload)));
    deny(()->PqSeal.commit(round,Hash.ZERO));
    deny(()->PqSeal.commit(new ConsensusRoundIdentifier(9,2),payload));
    deny(()->PqSeal.commit(new ConsensusRoundIdentifier(10,0),payload));
    System.out.println("VOTE "+Hash.hash(seal.encodedBytes()).toHexString());
  }

  // Real Netty TLS records cross JVM boundaries over pipes. No socket access.
  public static void main(String[] args)throws Exception{
    if(args[0].equals("votes")){votes();return;}
    var codec=new org.hyperledger.besu.ethereum.p2p.rlpx.framing.SnappyCompressor();
    var frames=new ArrayList<byte[]>();
    if(args.length==3){
      try(var in=new DataInputStream(new BufferedInputStream(new FileInputStream(args[2])))){
        for(int i=0;i<20;i++){
          int n=in.readInt();
          require(n>0 && n<=1048576);
          byte[] raw=new byte[n];
          in.readFully(raw);
          frames.add(raw);
        }
        require(in.read()==-1);
      }
    }else frames.add(new byte[]{1,2,3,4});
    int decoded=0;
    var received=Unpooled.buffer();
    var remote=Bytes.fromHexString(args[1]);
    var channel=new EmbeddedChannel(new ChannelInitializer<Channel>(){
      protected void initChannel(Channel c){
        PeerGate.install(c,args[0].equals("client")?remote:null);
        c.pipeline().addLast(new ChannelInboundHandlerAdapter(){
          public void channelActive(ChannelHandlerContext ctx){
            require(PeerGate.matches(ctx,remote));
            require(!PeerGate.matches(ctx,PqSeal.self.node()));
            System.out.println("PROBE AUTH");
            for(byte[] raw:frames){
              byte[] compressed=codec.compress(raw);
              ctx.writeAndFlush(Unpooled.buffer(4+compressed.length).writeInt(compressed.length).writeBytes(compressed));
            }
          }
        });
      }
    });
    var input=new BufferedReader(new InputStreamReader(System.in));
    for(int step=0;step<2048;step++){
      channel.runPendingTasks();if(channel.isOpen())channel.flushOutbound();
      ByteBuf data;
      while((data=channel.readOutbound())!=null){
        byte[] bytes=new byte[data.readableBytes()];data.readBytes(bytes);data.release();
        if(bytes.length>0)System.out.println("PROBE DATA "+Base64.getEncoder().encodeToString(bytes));
      }
      while((data=channel.readInbound())!=null){
        received.writeBytes(data);data.release();
        while(received.readableBytes()>=4){
          int n=received.getInt(received.readerIndex());
          require(n>0 && n<=1048576);
          if(received.readableBytes()<n+4)break;
          byte[] payload=new byte[n];
          received.skipBytes(4).readBytes(payload);
          require(Arrays.equals(frames.get(decoded++),codec.decompress(payload)));
          if(decoded==frames.size())System.out.println("PROBE MESSAGE");
        }
        if(received.readerIndex()>0)received.discardReadBytes();
      }
      if(!channel.isOpen()){System.out.println("PROBE CLOSED");break;}
      String line=input.readLine();
      if(line==null||line.equals("STOP"))break;
      channel.writeInbound(Unpooled.wrappedBuffer(Base64.getDecoder().decode(line)));
    }
    received.release();
    channel.finishAndReleaseAll();
  }
}
