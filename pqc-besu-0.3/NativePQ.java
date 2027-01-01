// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.math.BigInteger;
import java.util.*;
import org.hyperledger.besu.crypto.SignatureAlgorithmFactory;
import org.hyperledger.besu.datatypes.*;
import org.hyperledger.besu.ethereum.core.Transaction;
import org.hyperledger.besu.ethereum.core.ChainId;
import org.hyperledger.besu.ethereum.rlp.*;
import org.apache.tuweni.bytes.*;
import org.bouncycastle.jce.provider.BouncyCastleProvider;

public final class NativePQ {
  static final Provider BC = new BouncyCastleProvider();
  static final String[] ALG={"ML-DSA-65","SLH-DSA-SHA2-128S","SLH-DSA-SHA2-128F"};
  static final int[] LEN={3309,7856,17088};
  static final Bytes DOMAIN=Bytes.wrap("BesuLab/PQ/v2".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
  static final Map<Address,Binding> KEYS=new HashMap<>();
  record Binding(int scheme, PublicKey key) {}
  static {
    try {
      for(String row:Registry.ROWS){
        String[] fields=row.split(",");
        int i=Integer.parseInt(fields[0]);
        var pub=KeyFactory.getInstance(ALG[i],BC).generatePublic(
          new X509EncodedKeySpec(HexFormat.of().parseHex(fields[2])));
        if(KEYS.put(Address.fromHexString(fields[1]),new Binding(i,pub))!=null)
          throw new IllegalStateException("duplicate address");
      }
    } catch(GeneralSecurityException ex){throw new ExceptionInInitializerError(ex);}
  }

  // Besu's legacy in-memory model expects an SECP field. Never encoded or used for authentication.
  static Transaction.Builder builder(Address sender){
    return Transaction.builder().type(TransactionType.PQ).sender(sender).accessList(List.of())
      .signature(SignatureAlgorithmFactory.getInstance().createSignature(BigInteger.ONE,BigInteger.ONE,(byte)0));
  }
  static Bytes message(Transaction tx,int i){
    return Bytes.concatenate(DOMAIN,Bytes.fromHexString(Registry.NET),Bytes.of(0x71,i),
      tx.getSender().getBytes(),tx.encodedPreimage().slice(1));
  }
  public static boolean verify(Transaction tx){
    Binding b=KEYS.get(tx.getSender());
    if(b==null || tx.pqProof().size()!=LEN[b.scheme()]) return false;
    try{
      var v=Signature.getInstance(ALG[b.scheme()],BC);
      v.initVerify(b.key());
      v.update(message(tx,b.scheme()).toArray());
      return v.verify(tx.pqProof().toArray());
    }catch(GeneralSecurityException ex){return false;}
  }
  public static long charge(Transaction tx){
    return tx.getType()==TransactionType.PQ ? 25000L+4L*tx.pqProof().size() : 0;
  }
  static void encode(Transaction tx,RLPOutput out){
    out.startList();
    out.writeBytes(tx.getSender().getBytes());
    out.writeBytes(tx.encodedPreimage().slice(1));
    out.writeBytes(tx.pqProof());
    out.endList();
  }
  static Transaction decode(Bytes bytes){
    if(bytes.size()>150000 || bytes.get(0)!=0x71) throw new IllegalArgumentException("bad PQ size or tag");
    RLPInput in=RLP.input(bytes.slice(1));
    in.enterList();
    Address sender=Address.wrap(in.readBytes());
    Bytes body=in.readBytes();
    Bytes proof=in.readBytes();
    in.leaveList();
    if(proof.size()>17088) throw new IllegalArgumentException("proof too large");
    RLPInput t=RLP.input(body);
    t.enterList();
    var tx=builder(sender).chainId(ChainId.readFrom(t,32)).nonce(t.readLongScalar())
      .maxPriorityFeePerGas(Wei.of(t.readUInt256Scalar())).maxFeePerGas(Wei.of(t.readUInt256Scalar()))
      .gasLimit(t.readLongScalar()).to(t.readBytes(v->v.isEmpty()?null:Address.wrap(v)))
      .value(Wei.of(t.readUInt256Scalar())).payload(t.readBytes()).pqProof(proof).build();
    t.enterList(); t.leaveList(); t.leaveList();
    if(!TransactionEncoder.encodeOpaqueBytes(tx,EncodingContext.BLOCK_BODY).equals(bytes))
      throw new IllegalArgumentException("noncanonical PQ transaction");
    return tx;
  }
}
