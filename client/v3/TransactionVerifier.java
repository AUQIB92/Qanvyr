// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import org.apache.tuweni.bytes.Bytes;
import org.bouncycastle.jce.provider.BouncyCastleProvider;

/** Local implementation choice only. The transaction algorithm and encoding are fixed. */
final class TransactionVerifier {
  private static final Provider BC=new BouncyCastleProvider();
  private final Provider provider;

  TransactionVerifier(String name){
    provider=switch(name==null?"BC":name){
      case "BC" -> BC;
      case "SUN" -> Security.getProvider("SUN");
      default -> throw new IllegalArgumentException("PQ_TX_PROVIDER must be BC or SUN");
    };
    if(provider==null)throw new IllegalStateException("Missing transaction provider");
    try{
      Signature.getInstance("ML-DSA-65",provider);
      KeyFactory.getInstance("ML-DSA-65",provider);
    }catch(GeneralSecurityException ex){
      throw new IllegalStateException("Missing ML-DSA-65 support",ex);
    }
  }

  String name(){return provider.getName();}

  // Exact DER matches only. Never cache authorization, signatures or registry state.
  private static final int CAPACITY=capacity();
  private static int capacity(){
    int n=Integer.parseInt(System.getenv().getOrDefault("PQ_TX_KEY_CACHE","1"));
    if(n<1 || n>128)throw new IllegalArgumentException("PQ_TX_KEY_CACHE must be 1..128");
    return n;
  }
  private final ThreadLocal<java.util.LinkedHashMap<Long,ParsedKey>> recent=
      ThreadLocal.withInitial(()->new java.util.LinkedHashMap<>(16,0.75f,true));
  private record ParsedKey(Bytes der,PublicKey key) {}
  private final ThreadLocal<ParsedKey> LAST_KEY=new ThreadLocal<>();
  private PublicKey publicKey(Bytes key)throws GeneralSecurityException {
    if(key.size()!=1974)throw new InvalidKeyException("Expected ML-DSA-65 SPKI");
    var prior=LAST_KEY.get();
    if(prior!=null && prior.der().equals(key))return prior.key();
    // A short lookup hint is never sufficient for a hit. Check the entire encoding.
    long hint=0;
    if(CAPACITY>1){
      for(int i=24;i<32;i++)hint=(hint<<8)|(key.get(i)&255L);
      var hit=recent.get().get(hint);
      if(hit!=null && hit.der().equals(key)){
        LAST_KEY.set(hit);
        return hit.key();
      }
    }
    PublicKey p=KeyFactory.getInstance("ML-DSA-65",BC).generatePublic(new X509EncodedKeySpec(key.toArray()));
    if(!"ML-DSA-65".equalsIgnoreCase(p.getAlgorithm()) || !Bytes.wrap(p.getEncoded()).equals(key))throw new InvalidKeyException("noncanonical SPKI");
    if(provider!=BC){
      p=KeyFactory.getInstance("ML-DSA-65",provider).generatePublic(new X509EncodedKeySpec(key.toArray()));
      if(!Bytes.wrap(p.getEncoded()).equals(key))throw new InvalidKeyException("provider SPKI mismatch");
    }
    var parsed=new ParsedKey(Bytes.wrap(key.toArray()),p);
    if(CAPACITY>1){
      var cache=recent.get();
      cache.put(hint,parsed);
      if(cache.size()>CAPACITY)cache.pollFirstEntry();
    }
    LAST_KEY.set(parsed);
    return p;
  }
  boolean signature(Bytes key,Bytes msg,Bytes sig)throws GeneralSecurityException{
    if(sig.size()!=NativePQ.PROOF)return false;
    Signature v=Signature.getInstance("ML-DSA-65",provider);v.initVerify(publicKey(key));v.update(msg.toArray());return v.verify(sig.toArray());
  }
}
