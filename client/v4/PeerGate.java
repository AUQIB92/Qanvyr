// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import io.netty.buffer.ByteBuf;
import io.netty.channel.*;
import io.netty.handler.codec.ByteToMessageDecoder;
import io.netty.handler.ssl.*;
import io.netty.util.AttributeKey;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import javax.net.ssl.*;
import org.apache.tuweni.bytes.Bytes;

/** Require TLS and mutual proofs of peer identity before releasing channelActive to RLPx. */
public final class PeerGate extends ByteToMessageDecoder {
  private static final AttributeKey<Bytes> AUTH=AttributeKey.valueOf("pq.authenticated");
  private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(PeerGate.class);
  private static final java.security.cert.X509Certificate[] pins=new java.security.cert.X509Certificate[5];
  private static final SSLContext tls=create();
  private final Bytes expected;
  private final SSLEngine engine;
  private byte[] binding;
  private PeerGate(Bytes expected,SSLEngine engine) { this.expected=expected; this.engine=engine; }

  private static SSLContext create() {
    try {
      String profile=System.getenv("PQ_PROFILE");
      if(profile!=null && !"lab-hybrid".equals(profile))
        throw new IllegalStateException("Strict transport cannot use the RLPx peer pipeline");
      var home=PqSeal.home;
      char[] pass=Files.readString(PqSeal.credential("password")).trim().toCharArray();
      var keys=KeyStore.getInstance(PqSeal.credential("tls.p12").toFile(),pass);
      var km=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
      km.init(keys,pass);
      Arrays.fill(pass,'\0');
      var trust=KeyStore.getInstance("PKCS12");
      trust.load(null,null);
      var cf=java.security.cert.CertificateFactory.getInstance("X.509");
      for(int i=0;i<5;i++) try(var in=Files.newInputStream(home.resolve("../tls"+i+".cer"))) {
        var cert=(java.security.cert.X509Certificate)cf.generateCertificate(in);
        cert.checkValidity();
        for(int j=0;j<i;j++) if(cert.getPublicKey().equals(pins[j].getPublicKey()))
          throw new KeyStoreException("Duplicate TLS key");
        pins[i]=cert;
        trust.setCertificateEntry("peer"+i,cert);
      }
      for(var m:PqSeal.peers.values()){
        var cert=pins[m.index()];
        String hash=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
        if(PqSeal.isolated && !hash.equals(m.tlsPin())) throw new KeyStoreException("Roster TLS pin mismatch");
      }
      if(!pins[PqSeal.self.index()].equals(keys.getCertificate("peer")) || !keys.isKeyEntry("peer"))
        throw new KeyStoreException("Wrong local TLS identity");
      var tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
      tm.init(trust);
      var ctx=SSLContext.getInstance("TLSv1.3","SunJSSE");
      ctx.init(km.getKeyManagers(),tm.getTrustManagers(),null);
      return ctx;
    } catch(Exception e) { throw new ExceptionInInitializerError(e); }
  }
  public static void requireNode(Bytes node) {
    if(!PqSeal.self.node().equals(node)) throw new IllegalStateException("Wrong PQ identity for node");
  }
  public static void main(String[] args) throws Exception {
    requireNode(Bytes.fromHexString("0x"+args[0]));
    engine(true);
    engine(false);
    System.out.println("Loaded PQ identity "+PqSeal.self.address()+" ("+
        (PqSeal.voteKey==null?"observer":"validator")+")");
  }
  private static SSLEngine engine(boolean client) {
    var engine=tls.createSSLEngine();
    engine.setUseClientMode(client);
    var params=engine.getSSLParameters();
    params.setProtocols(new String[]{"TLSv1.3"});
    params.setCipherSuites(new String[]{"TLS_AES_256_GCM_SHA384"});
    params.setNamedGroups(new String[]{"X25519MLKEM768"});
    if(!client) params.setNeedClientAuth(true);
    engine.setSSLParameters(params);
    return engine;
  }
  public static void install(Channel ch,Bytes expected) {
    var engine=engine(expected!=null);
    var ssl=new SslHandler(engine);
    ssl.setHandshakeTimeoutMillis(8000);
    if(RelayMetrics.INSTANCE!=null)RelayMetrics.INSTANCE.install(ch);
    ch.pipeline().addLast(ssl,new PeerGate(expected,engine));
  }
  public static boolean matches(ChannelHandlerContext ctx,Bytes id) {
    boolean same=id.equals(ctx.channel().attr(AUTH).get());
    if(same) LOG.info("RLPx identity matched authenticated PQ peer {}",id);
    return same;
  }
  @Override public void channelActive(ChannelHandlerContext ctx) {
    ctx.executor().schedule(()->{ if(ctx.channel().attr(AUTH).get()==null) ctx.close(); },
        10,java.util.concurrent.TimeUnit.SECONDS);
  }
  private Signature proof(boolean client,Bytes id,boolean signing) throws Exception {
    var s=Signature.getInstance("ML-DSA-65",PqSeal.bc);
    if(signing) s.initSign(PqSeal.peerKey);
    else s.initVerify(PqSeal.peers.get(id).peer());
    s.update(binding);
    s.update((byte)(client?1:0));
    s.update(id.toArray());
    return s;
  }
  @Override public void userEventTriggered(ChannelHandlerContext ctx,Object event) throws Exception {
    if(!(event instanceof SslHandshakeCompletionEvent done)) { ctx.fireUserEventTriggered(event); return; }
    if(!done.isSuccess() || binding!=null) { ctx.close(); return; }
    try {
      binding=((ExtendedSSLSession)engine.getSession()).exportKeyingMaterialData(
          "EXPORTER-PQC-BESU-peer-v1",PqSeal.domain,48);
      Bytes id=PqSeal.self.node();
      byte[] sig=proof(expected!=null,id,true).sign();
      ctx.writeAndFlush(ctx.alloc().buffer(3373).writeBytes(id.toArray()).writeBytes(sig))
          .addListener(ChannelFutureListener.CLOSE_ON_FAILURE);
    } catch(Exception e) { ctx.close(); throw e; }
  }
  @Override protected void decode(ChannelHandlerContext ctx,ByteBuf in,List<Object> out) throws Exception {
    if(in.readableBytes()<3373) return;
    byte[] raw=new byte[64],sig=new byte[3309];
    in.readBytes(raw).readBytes(sig);
    Bytes id=Bytes.wrap(raw);
    var leaf=(java.security.cert.X509Certificate)engine.getSession().getPeerCertificates()[0];
    leaf.checkValidity();
    if(binding==null || id.equals(PqSeal.self.node()) || !PqSeal.peers.containsKey(id)
        || !leaf.equals(pins[PqSeal.peers.get(id).index()])
        || (expected!=null && !id.equals(expected)) || !proof(expected==null,id,false).verify(sig)) {
      in.skipBytes(in.readableBytes());
      ctx.close();
      return;
    }
    LOG.info("PQ peer authenticated node={} protocol={} cipher={} requiredGroup=X25519MLKEM768 proof=ML-DSA-65",
        id,engine.getSession().getProtocol(),engine.getSession().getCipherSuite());
    Arrays.fill(binding,(byte)0);
    ctx.channel().attr(AUTH).set(id);
    ctx.fireChannelActive();
    ctx.pipeline().remove(this);
  }
  @Override public void exceptionCaught(ChannelHandlerContext ctx,Throwable cause) { ctx.close(); }
}
