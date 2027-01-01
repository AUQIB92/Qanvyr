// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;
import java.security.GeneralSecurityException;
import org.apache.tuweni.bytes.Bytes;
import org.hyperledger.besu.evm.account.Account;
import org.hyperledger.besu.evm.account.MutableAccount;

/** Optional experimental extension, compiled only into an explicit privacy profile. */
final class ProtocolExtension {
  static final int LIMIT=1056768, PRIVATE=3, ZK=4;
  static boolean supports(int op){return op==PRIVATE||op==ZK;}
  static boolean formed(int op,Bytes data,Bytes network) throws GeneralSecurityException {
    return op==PRIVATE ? PrivateTransition.verify(data,network) : op==ZK && new ZkTransition(data).formed();
  }
  static boolean valid(int op,Bytes data,Bytes network,Account reg){
    return op==PRIVATE ? PrivateTransition.valid(data,reg) : op==ZK && new ZkTransition(data).valid(reg,network);
  }
  static void apply(int op,Bytes data,MutableAccount reg){
    if(op==PRIVATE)PrivateTransition.apply(data,reg);
    else if(op==ZK)new ZkTransition(data).apply(reg);
    else throw new IllegalArgumentException("Unsupported operation");
  }
  static String name(int op){return op==PRIVATE?"privateState":op==ZK?"zkState":"unknown";}
  static long extraGas(int op){return op==ZK?5900000L:0;}
  static int limit(int op){return op==ZK?LIMIT:150000;}
}
