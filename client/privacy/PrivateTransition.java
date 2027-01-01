// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import static org.hyperledger.besu.ethereum.core.encoding.NativePQ.*;
import java.security.GeneralSecurityException;
import org.apache.tuweni.bytes.Bytes;
import org.apache.tuweni.units.bigints.UInt256;
import org.hyperledger.besu.evm.account.Account;
import org.hyperledger.besu.evm.account.MutableAccount;

/** Generic attested state transition. No asset or application semantics in consensus. */
final class PrivateTransition {
  private static final int HEADER=136, KEY=1974, STEP=KEY+PROOF;
  private static final Bytes TAG=ascii("PQC-BESU/PrivateState/1");
  private final Bytes data,channel;
  private PrivateTransition(Bytes data) {
    if(data.size()!=HEADER+2*STEP)throw new IllegalArgumentException("Private transition size");
    this.data=data;
    channel=data.slice(0,32);
  }
  private Bytes key(int i){return data.slice(HEADER+i*STEP,KEY);}
  private UInt256 field(int offset){return UInt256.fromBytes(data.slice(offset,32));}
  private UInt256 seq(){return UInt256.fromBytes(data.slice(128,8));}
  private UInt256 index(String name){return slot("private/"+name,channel);}
  static boolean verify(Bytes data,Bytes network) throws GeneralSecurityException {
    var t=new PrivateTransition(data);
    if(t.channel.isZero() || t.field(32).isZero() || t.field(64).isZero() ||
        t.field(96).isZero() || t.field(32).equals(t.field(64)) ||
        t.seq().isZero() || t.key(0).equals(t.key(1)))return false;
    var msg=Bytes.concatenate(TAG,network,data.slice(0,HEADER));
    for(int i=0;i<2;i++)
      if(!signature(t.key(i),msg,data.slice(HEADER+i*STEP+KEY,PROOF)))return false;
    return true;
  }
  static boolean valid(Bytes data,Account registry){
    if(data.size()!=HEADER+2*STEP)return false;
    var t=new PrivateTransition(data);
    return registry.getStorageValue(t.index("image")).isZero()
        && registry.getStorageValue(t.index("root")).equals(t.field(32))
        && !t.seq().isZero() && registry.getStorageValue(t.index("seq")).equals(t.seq().subtract(UInt256.ONE))
        && registry.getStorageValue(t.index("key0")).equals(commitment(t.key(0)))
        && registry.getStorageValue(t.index("key1")).equals(commitment(t.key(1)));
  }
  static void apply(Bytes data,MutableAccount registry){
    var t=new PrivateTransition(data);
    registry.setStorageValue(t.index("root"),t.field(64));
    registry.setStorageValue(t.index("seq"),t.seq());
    registry.setStorageValue(t.index("record"),t.field(96));
  }
}
