// SPDX-License-Identifier: Apache-2.0
// Isolated JCA microbenchmark, no production provider or protocol changes.
import java.security.*;
import java.util.*;
import org.bouncycastle.jce.provider.BouncyCastleProvider;

public class Suites {
  static double pct(long[] samples,int p){
    Arrays.sort(samples);
    return samples[(samples.length*p-1)/100]/1000.0;
  }
  static void measure(Provider provider,String name,int count,int run)throws Exception{
    var key=KeyPairGenerator.getInstance(name,provider).generateKeyPair();
    var signer=Signature.getInstance(name,provider);
    var verifier=Signature.getInstance(name,provider);
    SecureRandom rng=new SecureRandom();
    signer.initSign(key.getPrivate(),rng);
    verifier.initVerify(key.getPublic());
    byte[] msg=new byte[32];
    long[] signs=new long[count],checks=new long[count],sizes=new long[count];
    for(int i=-count/4;i<count;i++){
      rng.nextBytes(msg);
      long start=System.nanoTime();
      signer.update(msg);
      byte[] proof=signer.sign();
      long end=System.nanoTime();
      verifier.update(msg);
      if(!verifier.verify(proof))throw new AssertionError("valid signature rejected");
      long finish=System.nanoTime();
      if(i>=0){signs[i]=end-start;checks[i]=finish-end;sizes[i]=proof.length;}
      if(i==0){
        msg[0]^=1;
        verifier.update(msg);
        if(verifier.verify(proof))throw new AssertionError("wrong message accepted");
      }
    }
    Arrays.sort(sizes);
    System.out.printf(Locale.ROOT,"%d,%s,%s,%s,%d,%d,%d,%d,%d,%.3f,%.3f,%.3f,%.3f%n",
      run,provider.getName(),provider.getVersionStr(),name,count,key.getPublic().getEncoded().length,
      sizes[0],sizes[count/2],sizes[count-1],pct(signs,50),pct(signs,95),pct(checks,50),pct(checks,95));
  }
  public static void main(String[] args)throws Exception{
    var bc=new BouncyCastleProvider();
    List<String> names=new ArrayList<>(List.of("ML-DSA-44","ML-DSA-65","ML-DSA-87",
      "FALCON-512","FALCON-1024","SLH-DSA-SHA2-128F","SLH-DSA-SHA2-192F","SUN:ML-DSA-65"));
    int run=Integer.parseInt(args[0]);
    Collections.rotate(names,run*3);
    for(String name:names)measure(name.startsWith("SUN:")?Security.getProvider("SUN"):bc,
      name.replace("SUN:",""),name.startsWith("SLH")?80:1000,run);
  }
}
