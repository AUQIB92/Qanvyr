package org.hyperledger.besu.ethereum.core.encoding;

import java.security.*;
import java.nio.file.*;
import java.math.BigInteger;
import java.util.*;
import org.apache.tuweni.bytes.*;
import org.hyperledger.besu.datatypes.*;
import org.hyperledger.besu.ethereum.core.Transaction;
import static org.hyperledger.besu.ethereum.core.encoding.NativePQ.*;

public class Trials {
  static Transaction tx(Address a,long value,Bytes proof){
    return builder(a).chainId(BigInteger.valueOf(73991)).nonce(0).gasLimit(400000)
        .maxFeePerGas(Wei.of(2000000000L)).maxPriorityFeePerGas(Wei.of(1))
        .to(Address.fromHexString("0x1111111111111111111111111111111111111111"))
        .value(Wei.of(value)).payload(Bytes.EMPTY).pqProof(proof).build();
  }
  static Bytes wire(Transaction t){return TransactionEncoder.encodeOpaqueBytes(t,EncodingContext.BLOCK_BODY);}
  static void save(String name,Bytes bytes)throws Exception{Files.writeString(Path.of(name),bytes.toHexString());}
  static String timing(long[] ns){
    Arrays.sort(ns);
    return String.format(Locale.ROOT,"%.3f/%.3f",ns[ns.length/2]/1e6,ns[(int)Math.ceil(.95*ns.length)-1]/1e6);
  }
  public static void main(String[] args)throws Exception{
    if(args[0].equals("generate")){
      var reg=new StringBuilder("package org.hyperledger.besu.ethereum.core.encoding; class Registry {static final String NET=\""+Registry.NET+"\"; static final String[] ROWS={");
      for(int i=0;i<3;i++){
        var kp=KeyPairGenerator.getInstance(ALG[i],BC).generateKeyPair();
        var addr=Address.extract(Bytes32.wrap(Hash.hash(Bytes.wrap(kp.getPublic().getEncoded())).getBytes()));
        reg.append("\""+i+","+addr.toHexString()+","+HexFormat.of().formatHex(kp.getPublic().getEncoded())+"\",");
        save("sender"+i,addr.getBytes());
        var signer=Signature.getInstance(ALG[i],BC);
        signer.initSign(kp.getPrivate());
        byte[] msg=message(tx(addr,125,Bytes.EMPTY),i).toArray();
        long[] times=new long[11];
        byte[] proof=null;
        for(int j=-2;j<times.length;j++){
          long start=System.nanoTime(); signer.update(msg); proof=signer.sign();
          if(j>=0)times[j]=System.nanoTime()-start;
        }
        var valid=wire(tx(addr,125,Bytes.wrap(proof)));
        save("valid"+i,valid);
        save("altered"+i,wire(tx(addr,126,Bytes.wrap(proof))));
        save("short"+i,wire(tx(addr,125,Bytes.wrap(proof).slice(1))));
        proof[0]^=1;
        save("bad"+i,wire(tx(addr,125,Bytes.wrap(proof))));
        System.out.println(ALG[i]+" proof="+proof.length+" wire="+valid.size()+" sign_ms_p50/p95="+timing(times));
      }
      Files.writeString(Path.of("Registry.java"),reg+"};}");
    }else{
      for(int i=0;i<3;i++){
        for(String k:List.of("bad","altered","short","valid")){
          Bytes w=Bytes.fromHexString(Files.readString(Path.of(k+i)));
          Transaction t=TransactionDecoder.decodeOpaqueBytes(w,EncodingContext.BLOCK_BODY);
          if(!wire(t.detachedCopy()).equals(w)||verify(t)!=k.equals("valid"))throw new AssertionError(k+i);
          if(k.equals("valid")){
            long[] times=new long[101];
            for(int j=-20;j<times.length;j++){
              long start=System.nanoTime();
              if(!verify(t))throw new AssertionError();
              if(j>=0)times[j]=System.nanoTime()-start;
            }
            System.out.println(ALG[i]+" verify_ms_p50/p95="+timing(times)+" roundtrip/negative checks PASS");
          }
        }
      }
    }
  }
}
