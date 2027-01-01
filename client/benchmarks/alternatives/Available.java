import java.security.*;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.pqc.jcajce.provider.BouncyCastlePQCProvider;
public class Available {
  public static void main(String[] args) {
    Security.addProvider(new BouncyCastleProvider());
    Security.addProvider(new BouncyCastlePQCProvider());
    for(var p:Security.getProviders())for(var svc:p.getServices())
      if(svc.getType().equals("Signature")&&svc.getAlgorithm().matches("(?i)(.*falcon.*|fn-dsa.*|ml-dsa.*|slh-dsa-sha2-.*)"))
        System.out.println(p.getName()+" "+svc.getAlgorithm()+" "+(p.getService("KeyPairGenerator",svc.getAlgorithm())!=null));
  }
}
