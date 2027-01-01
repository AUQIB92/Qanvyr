// SPDX-License-Identifier: Apache-2.0
import java.security.*;
import java.util.Arrays;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.hyperledger.besu.crypto.PqValidatorSignature;

public class Signatures {
  static final int N=4000;
  static String stats(long[] data){
    Arrays.sort(data);
    return "{\"p50us\":"+data[N/2]/1e3+",\"p95us\":"+data[N*95/100]/1e3+"}";
  }
  public static void main(String[] args)throws Exception{
    var provider=new BouncyCastleProvider();
    var pair=KeyPairGenerator.getInstance("ML-DSA-65",provider).generateKeyPair();
    var key=pair.getPublic().getEncoded();
    byte[] message=new byte[32],id=new byte[32],domain=new byte[32],chain={1,33,7};
    var random=new SecureRandom();random.nextBytes(message);random.nextBytes(id);random.nextBytes(domain);
    var signer=Signature.getInstance("ML-DSA-65",provider);
    var verifier=Signature.getInstance("ML-DSA-65",provider);
    signer.initSign(pair.getPrivate());verifier.initVerify(pair.getPublic());
    long[] sign=new long[N],verify=new long[N],voteSign=new long[N],voteVerify=new long[N];
    for(int i=-1000;i<N;i++){
      int height=i+1001;
      long a=System.nanoTime();
      signer.update(message);byte[] sig=signer.sign();
      long b=System.nanoTime();
      verifier.update(message);
      if(!verifier.verify(sig))throw new AssertionError();
      long c=System.nanoTime();
      byte[] encoded=PqValidatorSignature.sign(pair.getPrivate(),id,0,chain,domain,255,height,0,message).encode();
      long d=System.nanoTime();
      if(!PqValidatorSignature.decode(encoded).verify(key,chain,domain,255,height,0,message))throw new AssertionError();
      long e=System.nanoTime();
      if(i>=0){sign[i]=b-a;verify[i]=c-b;voteSign[i]=d-c;voteVerify[i]=e-d;}
    }
    System.out.println("{\"provider\":\""+provider.getVersionStr()+"\",\"samples\":"+N+
      ",\"sign\":"+stats(sign)+",\"verify\":"+stats(verify)+",\"voteSign\":"+stats(voteSign)+",\"voteVerify\":"+stats(voteVerify)+"}");
  }
}
