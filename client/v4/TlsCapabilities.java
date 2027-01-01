// SPDX-License-Identifier: Apache-2.0
// Inspect the configured provider. A reported capability is not a handshake.
import javax.net.ssl.SSLContext;
import java.util.Arrays;
public class TlsCapabilities {
  public static void main(String[] args) throws Exception {
    var context=SSLContext.getInstance("TLSv1.3","SunJSSE");
    context.init(null,null,null);
    var params=context.getSupportedSSLParameters();
    System.out.println(context.getProvider().getName()+" "+Runtime.version());
    System.out.println("groups "+Arrays.toString(params.getNamedGroups()));
    System.out.println("signatures "+Arrays.toString(params.getSignatureSchemes()));
  }
}
