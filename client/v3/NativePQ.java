// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.ethereum.core.encoding;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import org.apache.tuweni.bytes.*;
import org.apache.tuweni.units.bigints.UInt256;
import org.hyperledger.besu.crypto.SignatureAlgorithmFactory;
import org.hyperledger.besu.datatypes.*;
import org.hyperledger.besu.ethereum.core.ChainId;
import org.hyperledger.besu.ethereum.core.Transaction;
import org.hyperledger.besu.ethereum.rlp.*;
import org.hyperledger.besu.evm.account.*;
import org.hyperledger.besu.evm.worldstate.*;

/** Private v3 fresh London chain. State binding is performed separately from signature checking. */
public final class NativePQ {
  public static final Address REGISTRY = Address.fromHexString("0x000000000000000000000000000000000000f071");
  static final Bytes TAG=ascii("BesuLab/Tx/v3");
  static final Bytes TYPE=Bytes.of(0x72), STOP=Bytes.of(0);
  static final int SEND=0, ENROLL=1, ROTATE=2, PROOF=3309;
  static final TransactionVerifier VERIFIER=new TransactionVerifier(System.getenv("PQ_TX_PROVIDER"));
  static final BigInteger CHAIN=BigInteger.valueOf(73991);
  static final UInt256 NETWORK=slot("network",null);
  record Meta(Bytes network,long version,int op,Bytes key,Bytes replacement,Bytes approval,Bytes possession) {}
  static Bytes ascii(String s){return Bytes.wrap(s.getBytes(StandardCharsets.US_ASCII));}
  static Bytes rlp(Bytes... values){return RLP.encode(out->{out.startList();for(Bytes v:values)out.writeBytes(v);out.endList();});}
  static UInt256 slot(String name,Bytes id){
    Bytes label=ascii("BesuLab/Registry/v3/"+name);
    return UInt256.fromBytes(Hash.hash(id==null?label:rlp(label,id)).getBytes());
  }
  static UInt256 commitment(Bytes key){return UInt256.fromBytes(Hash.hash(key).getBytes());}
  static UInt256 uint(long n){return UInt256.valueOf(new BigInteger(Long.toUnsignedString(n)));}
  static Bytes scalar(long n){return n==0?Bytes.EMPTY:Bytes.minimalBytes(n);}
  static Address address(Bytes key){return Address.extract(Bytes32.wrap(Hash.hash(rlp(ascii("BesuLab/Address/v3"),Bytes.of(0),key)).getBytes()));}
  static boolean allowed(Address a){return a.getBytes().toUnsignedBigInteger().compareTo(BigInteger.valueOf(65535))>0;}
  static Bytes metaBytes(Meta m){return rlp(m.network,scalar(m.version),scalar(m.op),m.key,m.replacement,m.approval,m.possession);}
  static Meta readMeta(RLPInput in){
    Bytes network=in.readBytes();long version=in.readLongScalar();int op=in.readIntScalar();
    Bytes key=in.readBytes(),replacement=in.readBytes(),approval=in.readBytes(),possession=in.readBytes();
    if(network.size()!=32 || network.isZero() || key.isEmpty() || key.size()>4096 || replacement.size()>4096 || approval.size()>PROOF || possession.size()>PROOF)
      throw new IllegalArgumentException("bad PQ metadata");
    return new Meta(network,version,op,key,replacement,approval,possession);
  }
  static Meta meta(Transaction tx){RLPInput in=RLP.input(tx.pqProof());in.enterList();Meta m=readMeta(in);in.leaveList();return m;}
  static Bytes body(Transaction tx){return tx.encodedPreimage().slice(1);}
  static Bytes message(Transaction tx,Meta m,String role){return rlp(TAG,ascii(role),TYPE,tx.getSender().getBytes(),body(tx),m.network,scalar(m.version),scalar(m.op),m.key,m.replacement);}
  static boolean signature(Bytes key,Bytes msg,Bytes sig)throws GeneralSecurityException{
    return VERIFIER.signature(key,msg,sig);
  }
  public static boolean verify(Transaction tx){
    try{
      if(tx.getType()!=TransactionType.PQ || !tx.getChainIdentifier().toBigInteger().equals(CHAIN) || !allowed(tx.getSender()))return false;
      Meta m=meta(tx);
      boolean reserved=tx.getTo().filter(REGISTRY::equals).isPresent();
      switch(m.op){
        case SEND: if(m.version==0 || reserved || !m.replacement.isEmpty() || !m.possession.isEmpty())return false;break;
        case ENROLL: if(m.version!=0 || !reserved || tx.getNonce()!=0 || !address(m.key).equals(tx.getSender()) || !m.replacement.isEmpty() || !m.possession.isEmpty())return false;break;
        case ROTATE: if(m.version==0 || m.version==-1L || !reserved || m.replacement.isEmpty() || m.replacement.equals(m.key))return false;break;
        default:
          if(!ProtocolExtension.supports(m.op) || m.version==0 || !reserved || !m.replacement.isEmpty()
              || !m.possession.isEmpty() || !tx.getValue().isZero()
              || !ProtocolExtension.formed(m.op,tx.getPayload(),m.network))return false;
      }
      if((m.op==ENROLL || m.op==ROTATE) && (!tx.getValue().isZero() || !tx.getPayload().isEmpty()))return false;
      return signature(m.key,message(tx,m,"authorize"),m.approval) &&
          (m.op!=ROTATE || signature(m.replacement,message(tx,m,"replacement-possession"),m.possession));
    }catch(GeneralSecurityException | RuntimeException ex){return false;}
  }
  /** Must be called against the exact transaction pre-state (or current pool head). No mutable global key table. */
  public static boolean stateValid(Transaction tx,WorldView world){
    if(tx.getType()!=TransactionType.PQ)return false;
    Meta m=meta(tx);if(m.op!=SEND&&m.op!=ENROLL&&m.op!=ROTATE&&!ProtocolExtension.supports(m.op))return false;
    Account reg=world.get(REGISTRY);
    if(reg==null || reg.getNonce()!=1 || !reg.getCode().equals(STOP) || !reg.getStorageValue(NETWORK).equals(UInt256.fromBytes(m.network)))return false;
    Bytes a=tx.getSender().getBytes();UInt256 h=commitment(m.key);
    UInt256 version=reg.getStorageValue(slot("version",a)),active=reg.getStorageValue(slot("commitment",a));
    if(m.op==ENROLL)return version.isZero()&&active.isZero()&&reg.getStorageValue(slot("used",h)).isZero();
    if(!version.equals(uint(m.version)) || !active.equals(h) || version.isZero())return false;
    if(ProtocolExtension.supports(m.op))return ProtocolExtension.valid(m.op,tx.getPayload(),m.network,reg);
    return m.op!=ROTATE || reg.getStorageValue(slot("used",commitment(m.replacement))).isZero();
  }
  /** Runs only after a successful native registry transaction; ordinary EVM code cannot write these slots. */
  public static void applyOperation(Transaction tx,WorldUpdater world,long height){
    Meta m=meta(tx);if(m.op==SEND)return;
    if(m.op!=ENROLL&&m.op!=ROTATE&&!ProtocolExtension.supports(m.op))throw new IllegalStateException("unknown PQ operation");
    if(!stateValid(tx,world))throw new IllegalStateException("PQ registry changed during transaction");
    MutableAccount reg=world.getAccount(REGISTRY);Bytes a=tx.getSender().getBytes();
    if(ProtocolExtension.supports(m.op)){ProtocolExtension.apply(m.op,tx.getPayload(),reg);return;}
    UInt256 h=commitment(m.op==ENROLL?m.key:m.replacement);
    reg.setStorageValue(slot("version",a),uint(m.version+1));
    reg.setStorageValue(slot("commitment",a),h);
    reg.setStorageValue(slot("height",a),uint(height));
    reg.setStorageValue(slot("used",h),UInt256.ONE);
  }
  public static String keyVersion(Transaction tx){return "0x"+Long.toUnsignedString(meta(tx).version,16);}
  public static String operation(Transaction tx){return switch(meta(tx).op){case SEND -> "send";case ENROLL -> "enroll";case ROTATE -> "rotate";default -> ProtocolExtension.name(meta(tx).op);};}
  public static String network(Transaction tx){return meta(tx).network.toHexString();}
  public static String keyCommitment(Transaction tx){return commitment(meta(tx).key).toHexString();}
  public static long charge(Transaction tx){
    if(tx.getType()!=TransactionType.PQ)return 0;
    int op=meta(tx).op;
    // Conservative development schedule. Charge independently of verifier cache hits.
    return 25000L+4L*tx.pqProof().size()+(op==SEND?0:100000L+ProtocolExtension.extraGas(op));
  }
  static Transaction.Builder builder(Address sender){return Transaction.builder().type(TransactionType.PQ).sender(sender).accessList(List.of())
      .signature(SignatureAlgorithmFactory.getInstance().createSignature(BigInteger.ONE,BigInteger.ONE,(byte)0));}
  static void encode(Transaction tx,RLPOutput out){
    Meta m=meta(tx);out.startList();out.writeBytes(tx.getSender().getBytes());out.writeBytes(body(tx));
    out.writeBytes(m.network);out.writeLongScalar(m.version);out.writeIntScalar(m.op);out.writeBytes(m.key);out.writeBytes(m.replacement);out.writeBytes(m.approval);out.writeBytes(m.possession);out.endList();
  }
  static Transaction decode(Bytes bytes){
    if(bytes.size()<2 || bytes.size()>ProtocolExtension.LIMIT || bytes.get(0)!=0x72)throw new IllegalArgumentException("bad PQ size or tag");
    RLPInput in=RLP.input(bytes.slice(1));in.enterList();Address sender=Address.wrap(in.readBytes());Bytes body=in.readBytes();Meta m=readMeta(in);in.leaveList();
    if(bytes.size()>ProtocolExtension.limit(m.op) || (m.op!=SEND && m.op!=ENROLL && m.op!=ROTATE && !ProtocolExtension.supports(m.op)))throw new IllegalArgumentException("bad PQ size");
    RLPInput t=RLP.input(body);t.enterList();
    Transaction tx=builder(sender).chainId(ChainId.readFrom(t,32)).nonce(t.readLongScalar())
        .maxPriorityFeePerGas(Wei.of(t.readUInt256Scalar())).maxFeePerGas(Wei.of(t.readUInt256Scalar()))
        .gasLimit(t.readLongScalar()).to(t.readBytes(v->v.isEmpty()?null:Address.wrap(v)))
        .value(Wei.of(t.readUInt256Scalar())).payload(t.readBytes()).pqProof(metaBytes(m)).build();
    t.enterList();t.leaveList();t.leaveList();
    if(!TransactionEncoder.encodeOpaqueBytes(tx,EncodingContext.BLOCK_BODY).equals(bytes))throw new IllegalArgumentException("noncanonical PQ transaction");
    return tx;
  }
}
