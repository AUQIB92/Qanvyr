// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.*;
import org.xerial.snappy.Snappy;

/** Encoder-only optimization. No state, new frame type, or changes to the inbound decoder. */
public final class AdaptiveRelay {
  private static final boolean ENABLED = switch(System.getenv().getOrDefault("PQ_RELAY","off")){
    case "off" -> false;
    case "adaptive" -> true;
    default -> throw new IllegalArgumentException("PQ_RELAY must be off or adaptive");
  };
  private static final int KEY=1974, MAX=2*1024*1024;
  // RLP string length, DER prefix and ML-DSA-65 algorithm identifier.
  private static final byte[] PREFIX=HexFormat.of().parseHex("b907b6308207b2300b0609608648016503040312038207a100");
  private AdaptiveRelay(){}

  public static byte[] compress(byte[] raw)throws IOException{
    RelayMetrics metrics=RelayMetrics.INSTANCE;
    long begin=metrics==null?0:System.nanoTime();
    byte[] base=Snappy.compress(raw);
    byte[] selected=select(raw,base);
    if(metrics!=null)metrics.frame(raw.length,base.length,selected.length,System.nanoTime()-begin);
    return selected;
  }
  private static byte[] select(byte[] raw,byte[] base)throws IOException{
    if(!ENABLED || raw.length<10000 || raw.length>MAX || base.length*100L<raw.length*63L)return base;
    Map<Long,Integer> seen=new HashMap<>();
    ByteArrayOutputStream out=null;
    int cursor=0, hits=0;
    for(int i=0;i<=raw.length-KEY-3;i++){
      if(raw[i]!=PREFIX[0] || !Arrays.equals(raw,i,i+PREFIX.length,PREFIX,0,PREFIX.length))continue;
      if(++hits>512)return base;
      int start=i+3;
      long tag=0;
      for(int j=0;j<8;j++)tag=(tag<<8)|(raw[i+PREFIX.length+j]&255L);
      Integer prev=seen.put(tag,start);
      if(prev!=null && Arrays.equals(raw,prev,prev+KEY,raw,start,start+KEY)){
        if(out==null){
          out=new ByteArrayOutputStream(base.length);
          out.write(base,0,header(base));
        }
        // Reuse identical neighboring calldata and envelope fields, bounded per key.
        int distance=start-prev, width=distance<=65535?2:4;
        int lo=start,hi=start+KEY;
        while(lo>cursor && lo>distance && start-lo<256 && raw[lo-1]==raw[lo-distance-1])lo--;
        while(hi<raw.length && hi-start-KEY<16 && raw[hi]==raw[hi-distance])hi++;
        append(out,raw,cursor,lo);
        // Standard Snappy COPY_2 and COPY_4 tags. Copy lengths are at most 64.
        for(int left=hi-lo;left>0;left-=64){
          out.write(((Math.min(64,left)-1)<<2)|(width==2?2:3));
          for(int k=0;k<width;k++)out.write(distance>>>(8*k));
        }
        cursor=hi;
        i=hi-1;
        if(out.size()>=base.length)return base;
      }else i=start+KEY-1;
    }
    if(out==null)return base;
    append(out,raw,cursor,raw.length);
    if(out.size()>=base.length)return base;
    byte[] candidate=out.toByteArray();
    return Arrays.equals(raw,Snappy.uncompress(candidate))?candidate:base;
  }
  private static int header(byte[] block){
    int n=0;
    while(block[n++]<0){}
    return n;
  }
  // Segment-local backreferences remain valid when appended at a later offset.
  private static void append(ByteArrayOutputStream out,byte[] raw,int from,int to)throws IOException{
    if(to==from)return;
    byte[] block=Snappy.compress(Arrays.copyOfRange(raw,from,to));
    int n=header(block);
    out.write(block,n,block.length-n);
  }
}
