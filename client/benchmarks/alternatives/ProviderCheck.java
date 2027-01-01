// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import java.security.*;
import org.apache.tuweni.bytes.Bytes;

public class ProviderCheck {
  public static void main(String[] args)throws Exception{
    if(!new TransactionVerifier(null).name().equals("BC"))throw new AssertionError();
    for(String invalid:new String[]{"","auto","sun","other"}){
      try{new TransactionVerifier(invalid);throw new AssertionError();}
      catch(IllegalArgumentException expected){}
    }
    var verifier=NativePQ.VERIFIER;
    var gen=KeyPairGenerator.getInstance("ML-DSA-65","SUN");
    var keys=gen.generateKeyPair();
    var pub=Bytes.wrap(keys.getPublic().getEncoded());
    var other=Bytes.wrap(gen.generateKeyPair().getPublic().getEncoded());
    var msg=Bytes.of(1,2,3);
    var signer=Signature.getInstance("ML-DSA-65","SUN");
    signer.initSign(keys.getPrivate());
    signer.update(msg.toArray());
    var sig=Bytes.wrap(signer.sign());
    if(!verifier.signature(pub,msg,sig)||verifier.signature(other,msg,sig)
       ||verifier.signature(pub,Bytes.of(2),sig)||verifier.signature(pub,msg,sig.slice(1))
       ||!verifier.signature(pub,msg,sig))throw new AssertionError();
    try{verifier.signature(pub.slice(1),msg,sig);throw new AssertionError();}
    catch(InvalidKeyException expected){}
    // The same lookup hint with a different DER must never reuse the original key.
    byte[] changed=pub.toArray();
    changed[changed.length-1]^=1;
    if(verifier.signature(Bytes.wrap(changed),msg,sig))throw new AssertionError("hint collision");
    for(int i=0;i<130;i++){
      var fresh=Bytes.wrap(gen.generateKeyPair().getPublic().getEncoded());
      if(verifier.signature(fresh,msg,sig))throw new AssertionError("wrong signer");
    }
    if(!verifier.signature(pub,msg,sig))throw new AssertionError("evicted key");
    System.out.println(verifier.name());
  }
}
