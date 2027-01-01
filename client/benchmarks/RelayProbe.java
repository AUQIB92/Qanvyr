// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.apache.tuweni.bytes.Bytes;
import org.hyperledger.besu.datatypes.Hash;
import org.hyperledger.besu.ethereum.p2p.rlpx.framing.SnappyCompressor;
import org.hyperledger.besu.consensus.common.bft.ConsensusRoundIdentifier;
import org.hyperledger.besu.ethereum.rlp.RLP;
import org.xerial.snappy.Snappy;

public final class RelayProbe {
  static final SnappyCompressor codec=new SnappyCompressor();
  static void check(boolean ok){if(!ok)throw new AssertionError();}
  static void reply(String s){System.out.println("RELAY "+s);}
  static byte[] batch(List<String> rows){
    return RLP.encode(out->{
      out.startList();
      for(String row:rows)out.writeBytes(Bytes.fromHexString(row));
      out.endList();
    }).toArray();
  }
  static void test(byte[] raw)throws Exception{
    byte[] wire=codec.compress(raw),base=Snappy.compress(raw);
    check(wire.length<=base.length && Arrays.equals(Snappy.uncompress(wire),raw));
    if(!"adaptive".equals(System.getenv("PQ_RELAY")))check(Arrays.equals(wire,base));
  }
  static void bench(String path)throws Exception{
    var rows=Files.readAllLines(Path.of(path));
    check(rows.size()==3000);
    var rng=new Random(42);
    for(int n:new int[]{0,1,3948,65535,65536,2097152,2097153}){
      byte[] x=new byte[n];rng.nextBytes(x);test(x);
    }
    byte[] key=HexFormat.of().parseHex("b907b6308207b2300b0609608648016503040312038207a100");
    for(int n:new int[]{1977,2000,65535,65536,100000,1800000}){
      byte[] x=new byte[n+1977];rng.nextBytes(x);
      System.arraycopy(key,0,x,0,key.length);
      System.arraycopy(x,0,x,n,1977);
      test(x);
      x[x.length-1]^=1;test(x);
    }
    for(int size:Boolean.getBoolean("pq.scale")?new int[]{1,10,100,200}:new int[]{1,10,100}){
      long base=0,wire=0,plain=0,tc=0,ts=0;
      int wins=0;
      for(int i=0;i<3000;i+=size){
        byte[] raw=batch(rows.subList(i,i+size));
        long t=System.nanoTime();
        byte[] a=Snappy.compress(raw);
        long m=System.nanoTime();
        byte[] b=codec.compress(raw);
        long end=System.nanoTime();
        check(b.length<=a.length && Arrays.equals(raw,Snappy.uncompress(b)));
        if(i<1000)continue;
        plain+=raw.length;base+=a.length;wire+=b.length;
        if(b.length<a.length)wins++;
        ts+=m-t;tc+=end-m;
      }
      if(size==100 && wire<base && "adaptive".equals(System.getenv("PQ_RELAY")))check(wins>0);
      else if(!"adaptive".equals(System.getenv("PQ_RELAY")))check(wins==0);
      reply(String.join(",",Path.of(path).getParent().getFileName().toString(),""+size,""+plain,""+base,""+wire,""+wins,""+(ts/1000),""+(tc/1000)));
    }
  }
  public static void main(String[] args)throws Exception{
    if(args[0].equals("bench")){for(int i=1;i<args.length;i++)bench(args[i]);return;}
    var in=new BufferedReader(new InputStreamReader(System.in));
    var enc=Base64.getEncoder();var dec=Base64.getDecoder();
    reply("READY "+PqSeal.self.index());
    Hash digest=null;long h=0;
    for(String line;(line=in.readLine())!=null;){
      String[] a=line.split(" ");
      switch(a[0]){
        case "PACK" -> reply(enc.encodeToString(codec.compress(dec.decode(a[1]))));
        case "LOAD" -> {
          h=Long.parseLong(a[1]);
          digest=Hash.hash(Bytes.wrap(codec.decompress(dec.decode(a[2]))));
          reply(digest.toHexString());
        }
        case "VOTE" -> reply(enc.encodeToString(PqSeal.commit(new ConsensusRoundIdentifier(h,0),digest).encodedBytes().toArray()));
        case "COUNT" -> {
          var unique=new HashSet<>();
          for(int i=1;i<a.length;i++){
            var signer=PqSeal.decode(Bytes.wrap(dec.decode(a[i]))).committer(h,0,digest);
            if(signer!=null)unique.add(signer);
          }
          reply(""+unique.size());
        }
        default -> throw new IllegalArgumentException();
      }
    }
  }
}
