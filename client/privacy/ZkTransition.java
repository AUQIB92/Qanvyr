// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import static org.hyperledger.besu.ethereum.core.encoding.NativePQ.*;
import java.io.IOException;
import java.nio.file.*;
import java.security.*;
import java.util.concurrent.TimeUnit;
import org.apache.tuweni.bytes.Bytes;
import org.apache.tuweni.units.bigints.UInt256;
import org.hyperledger.besu.evm.account.Account;
import org.hyperledger.besu.evm.account.MutableAccount;

/** Experimental, explicitly provisioned channels. No operator fallback. */
final class ZkTransition {
  private final Bytes data;
  ZkTransition(Bytes data){this.data=data;}
  private UInt256 slotFor(String name){return slot("private/"+name,data.slice(0,32));}
  private UInt256 field(int pos){return UInt256.fromBytes(data.slice(pos,32));}
  private UInt256 sequence(){return UInt256.fromBytes(data.slice(128,8));}
  boolean formed(){
    return data.size()>136 && data.size()<=1048576 && !field(0).isZero()
        && !field(32).isZero() && !field(64).isZero() && !field(96).isZero()
        && !field(32).equals(field(64)) && !sequence().isZero();
  }
  boolean valid(Account reg,Bytes network){
    if(!formed() || !reg.getStorageValue(slotFor("root")).equals(field(32))
        || !reg.getStorageValue(slotFor("seq")).equals(sequence().subtract(UInt256.ONE))
        || !reg.getStorageValue(slotFor("key0")).isZero()
        || !reg.getStorageValue(slotFor("key1")).isZero())return false;
    UInt256 image=reg.getStorageValue(slotFor("image"));
    return !image.isZero() && verifyProof(Bytes.concatenate(image.toBytes(),network,data));
  }
  void apply(MutableAccount reg){
    reg.setStorageValue(slotFor("root"),field(64));
    reg.setStorageValue(slotFor("seq"),sequence());
    reg.setStorageValue(slotFor("record"),field(96));
  }
  // Only cache successful verification of the exact image, network, header and seal.
  // Account, sequence and current-root checks always run, including during replay.
  private static final java.util.LinkedHashSet<Bytes> verified = new java.util.LinkedHashSet<>();
  private static synchronized boolean verifyProof(Bytes input){
    Bytes digest=org.hyperledger.besu.datatypes.Hash.hash(input).getBytes();
    if(verified.contains(digest))return true;
    String path=System.getenv("PQ_ZK_VERIFIER"), expected=System.getenv("PQ_ZK_SHA256");
    if(path==null || expected==null || !Path.of(path).isAbsolute())
      throw new IllegalStateException("ZK verifier unavailable");
    try{
      var checksum=MessageDigest.getInstance("SHA-256");
      try(var file=Files.newInputStream(Path.of(path))){
        file.transferTo(new DigestOutputStream(java.io.OutputStream.nullOutputStream(),checksum));
      }
      if(!java.util.HexFormat.of().formatHex(checksum.digest()).equals(expected))
        throw new IllegalStateException("ZK verifier digest mismatch");
      var builder=new ProcessBuilder(path,"verify")
          .redirectError(ProcessBuilder.Redirect.DISCARD);
      builder.environment().clear();
      Process child=builder.start();
      try{
        var result=child.onExit().orTimeout(30,TimeUnit.SECONDS)
            .whenComplete((p,err)->{if(err!=null)child.destroyForcibly();});
        try(var out=child.getOutputStream()){out.write(input.toArray());}
        byte[] reply;
        try(var in=child.getInputStream()){reply=in.readNBytes(2);}
        int code=result.join().exitValue();
        if(code!=0 || reply.length!=1 || (reply[0]!='V' && reply[0]!='I'))
          throw new IllegalStateException("ZK verifier protocol failure, exit "+code);
        if(reply[0]=='I')return false;
        if(verified.size()>=256)verified.removeFirst();
        verified.add(digest);
        return true;
      }finally{child.destroyForcibly();}
    }catch(IOException | GeneralSecurityException ex){throw new IllegalStateException("ZK verifier failure",ex);}
  }
}
