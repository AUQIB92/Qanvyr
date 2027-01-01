// SPDX-License-Identifier: Apache-2.0
import org.hyperledger.besu.ethereum.core.encoding.Execution;
public final class Matrix {
  public static void main(String[] paths)throws Exception{
    for(String path:paths)Execution.main(new String[]{path,"pq","1000"});
  }
}
