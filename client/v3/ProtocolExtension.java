// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;
import org.apache.tuweni.bytes.Bytes;
import org.hyperledger.besu.evm.account.Account;
import org.hyperledger.besu.evm.account.MutableAccount;

/** Core profile. No optional registry operations, service loaders or runtime switches. */
final class ProtocolExtension {
  static final int LIMIT=150000;
  static boolean supports(int op){return false;}
  static boolean formed(int op,Bytes data,Bytes network){return false;}
  static boolean valid(int op,Bytes data,Bytes network,Account registry){return false;}
  static void apply(int op,Bytes data,MutableAccount registry){throw new IllegalArgumentException("Unsupported operation");}
  static String name(int op){return "unknown";}
  static long extraGas(int op){return 0;}
  static int limit(int op){return LIMIT;}
}
