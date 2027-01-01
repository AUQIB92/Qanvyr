// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import java.nio.file.*;
import java.security.*;
import java.security.spec.*;
import java.util.*;
import org.apache.tuweni.bytes.Bytes;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.hyperledger.besu.consensus.common.bft.ConsensusRoundIdentifier;
import org.hyperledger.besu.consensus.common.bft.payload.Payload;
import org.hyperledger.besu.crypto.PqValidatorSignature;
import org.hyperledger.besu.datatypes.*;

/** Single fresh network per JVM. Only the first four roster entries may sign consensus. */
public final class PqSeal {
  static final Path home = Path.of(Objects.requireNonNull(System.getenv("PQ_HOME")));
  static final boolean isolated=System.getenv("PQ_CREDENTIALS")!=null;
  static final Path secrets=isolated ? Path.of(System.getenv("PQ_CREDENTIALS")).toAbsolutePath().normalize() : home;
  static final Provider bc = new BouncyCastleProvider();
  static final byte[] chain = Bytes.fromHexString("0x012107").toArray();
  static final byte[] domain;
  static final Map<Bytes,Member> peers = new HashMap<>(), validators = new HashMap<>();
  static final Member self;
  static final PrivateKey peerKey, voteKey;
  record Member(Bytes node, Address address, Bytes id, byte[] vote, PublicKey peer, int index, String tlsPin) {}
  static Path credential(String name) throws Exception {
    Path file=secrets.resolve(name);
    if(isolated && (!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)
        || Files.getPosixFilePermissions(file).stream().anyMatch(p->!p.name().startsWith("OWNER_"))))
      throw new InvalidKeyException("Credential must be a private regular file: "+name);
    return file;
  }
  private static PublicKey parse(String field, Set<String> used) throws Exception {
    byte[] der=Base64.getDecoder().decode(field);
    PublicKey key=KeyFactory.getInstance("ML-DSA-65",bc).generatePublic(new X509EncodedKeySpec(der));
    if (!"ML-DSA-65".equalsIgnoreCase(key.getAlgorithm()) ||
        !Arrays.equals(key.getEncoded(),der) || !field.equals(Base64.getEncoder().encodeToString(der))
        || !used.add(field)) throw new InvalidKeyException("Malformed or duplicate roster key");
    return key;
  }
  static PrivateKey load(String name) throws Exception {
    byte[] bytes=Files.readAllBytes(credential(name));
    try { return KeyFactory.getInstance("ML-DSA-65",bc).generatePrivate(new PKCS8EncodedKeySpec(bytes)); }
    finally { Arrays.fill(bytes,(byte)0); }
  }
  static {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      var roster = home.resolve("../roster");
      var genesis = Files.readAllBytes(home.resolve("../chain/genesis.json"));
      var rosterBytes=Files.readAllBytes(roster);
      Bytes pin=Bytes.wrap(digest.digest(rosterBytes));
      var json=new com.fasterxml.jackson.databind.ObjectMapper().readTree(genesis);
      var rlp=org.hyperledger.besu.ethereum.rlp.RLP.input(Bytes.fromHexString(json.required("extraData").asText()));
      rlp.enterList();
      var vanity=rlp.readBytes();
      var committee=rlp.readList(Address::readFrom,4);
      if (!vanity.equals(pin) || json.path("config").path("chainId").asLong()!=73991 || committee.size()!=4)
        throw new InvalidKeyException("Missing roster commitment");
      domain = digest.digest(genesis);
      if(isolated && (!HexFormat.of().formatHex(domain).equals(System.getenv("PQ_GENESIS_SHA256"))
          || secrets.toRealPath().startsWith(home.getParent().toRealPath())))
        throw new InvalidKeyException("Genesis pin or credential location invalid");
      if(new HashSet<>(committee).size()!=4) throw new InvalidKeyException("Duplicate validator address");
      var keys = new HashSet<String>();
      var rows = new String(rosterBytes,java.nio.charset.StandardCharsets.US_ASCII).lines().toList();
      if (rows.size()!=5) throw new InvalidKeyException("Committee size");
      for (int i=0;i<5;i++) {
        String[] f=rows.get(i).split(" ",-1);
        if(f.length!=(isolated?5:3) || (i==4 && !f[2].equals("-"))
            || (isolated && !f[3].matches("[0-9a-f]{64}"))) throw new InvalidKeyException("Malformed roster");
        Bytes node=Bytes.fromHexString(f[0]);
        if(node.size()!=64) throw new InvalidKeyException("Invalid node ID");
        var peer=parse(f[1],keys);
        byte[] vote=i<4 ? parse(f[2],keys).getEncoded() : new byte[0];
        var id=Hash.hash(Bytes.concatenate(Bytes.wrap(chain),node,Bytes.wrap(vote))).getBytes();
        var m=new Member(node,Address.extract(org.apache.tuweni.bytes.Bytes32.wrap(Hash.hash(node).getBytes())),id,vote,peer,i,isolated?f[3]:"");
        if ((i<4)!=committee.contains(m.address)) throw new InvalidKeyException("Genesis committee mismatch");
        if (peers.put(node,m)!=null || (i<4 && validators.put(id,m)!=null))
          throw new InvalidKeyException("Duplicate member");
      }
      self=Objects.requireNonNull(peers.get(Bytes.fromHexString(Files.readString(home.resolve("id")).trim())));
      peerKey=load("peer.der");
      voteKey=self.vote.length==0 ? null : load("vote.der");
      checkPair(peerKey,self.peer);
      if(voteKey!=null) checkPair(voteKey,KeyFactory.getInstance("ML-DSA-65",bc)
          .generatePublic(new X509EncodedKeySpec(self.vote)));
    } catch(Exception e) { throw new ExceptionInInitializerError(e); }
  }
  private static void checkPair(PrivateKey key,PublicKey pub) throws GeneralSecurityException {
    var signature=Signature.getInstance("ML-DSA-65",bc);
    signature.initSign(key);
    signature.update(domain);
    var proof=signature.sign();
    signature.initVerify(pub);
    signature.update(domain);
    if(!signature.verify(proof)) throw new InvalidKeyException("Local ML-DSA key mismatch");
  }
  private final PqValidatorSignature proof;
  private PqSeal(PqValidatorSignature p) { proof=p; }
  public static PqSeal decode(Bytes b) {
    if (b.size()!=3354) throw new IllegalArgumentException("Invalid PQ seal size");
    return new PqSeal(PqValidatorSignature.decode(b.toArray()));
  }
  public Bytes encodedBytes() { return Bytes.wrap(proof.encode()); }
  public boolean equals(Object other) { return other instanceof PqSeal s && encodedBytes().equals(s.encodedBytes()); }
  public int hashCode() { return encodedBytes().hashCode(); }
  private static PqSeal make(int type, ConsensusRoundIdentifier r, Hash h) {
    if (voteKey==null) throw new IllegalStateException("Observer cannot vote");
    try {
      return VoteStore.sign(type,r.getSequenceNumber(),r.getRoundNumber(),h);
    } catch(GeneralSecurityException e) { throw new IllegalStateException(e); }
  }
  public static PqSeal sign(Payload p) { return make(p.getMessageType(),p.getRoundIdentifier(),p.hashForSignature()); }
  public static PqSeal commit(ConsensusRoundIdentifier r, Hash h) { return make(255,r,h); }
  private Address verify(int type,long height,int round,Hash h) {
    Member m=validators.get(Bytes.wrap(proof.validatorId()));
    try {
      if(m!=null && proof.keyEpoch()==0 && height>0 &&
          proof.verify(m.vote,chain,domain,type,height,round,h.getBytes().toArray())) return m.address;
    } catch(GeneralSecurityException e) { return null; }
    return null;
  }
  public Address committer(long height,int round,Hash h) { return verify(255,height,round,h); }
  public Address author(Payload p) {
    var r=p.getRoundIdentifier();
    return verify(p.getMessageType(),r.getSequenceNumber(),r.getRoundNumber(),p.hashForSignature());
  }
}
