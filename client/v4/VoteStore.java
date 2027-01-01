// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.pq;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import org.apache.tuweni.bytes.Bytes;
import org.hyperledger.besu.crypto.PqValidatorSignature;
import org.hyperledger.besu.datatypes.Hash;
import static java.nio.file.StandardOpenOption.*;

/** One durable high-water record per QBFT message type, shared across JVM restarts. */
final class VoteStore {
  private VoteStore() {}
  private static final int SIZE=8+4+32+3354;

  static synchronized PqSeal sign(int type,long height,int round,Hash hash)
      throws GeneralSecurityException {
    if (height<=0 || round<0 || !((type>=18 && type<=21) || type==255))
      throw new IllegalArgumentException("Invalid QBFT coordinates");
    Path dir=PqSeal.home.resolve("votes");
    Path file=dir.resolve(Integer.toString(type));
    try(var lockFile=FileChannel.open(dir.resolve("lock"),WRITE,LinkOption.NOFOLLOW_LINKS);
        var lock=lockFile.lock()){
      if (!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS) || Files.size(file)>SIZE)
        throw new IOException("Invalid signing state file");
      byte[] prior=Files.readAllBytes(file);
      if(PqSeal.isolated){
        if(prior.length==0)throw new IOException("Truncated signing state");
        if(Arrays.equals(prior,new byte[]{0}))prior=new byte[0];
      }
      if(prior.length!=0){
        if(prior.length!=SIZE)throw new IOException("Incomplete validator record");
        var b=ByteBuffer.wrap(prior);
        long h=b.getLong();
        int r=b.getInt();
        byte[] digest=new byte[32],encoded=new byte[3354];
        b.get(digest).get(encoded);
        var old=PqValidatorSignature.decode(encoded);
        if(h<=0 || r<0 || old.keyEpoch()!=0 ||
            !Arrays.equals(old.validatorId(),PqSeal.self.id().toArray()) ||
            !old.verify(PqSeal.self.vote(),PqSeal.chain,PqSeal.domain,type,h,r,digest))
          throw new IOException("Invalid validator record");
        if(height<h || (height==h && round<r))
          throw new IllegalStateException("Refusing to sign an earlier QBFT round");
        if(height==h && round==r){
          if(!Arrays.equals(digest,hash.getBytes().toArray()))
            throw new IllegalStateException("Refusing conflicting QBFT vote");
          sync(dir);
          return PqSeal.decode(Bytes.wrap(encoded));
        }
      }
      byte[] digest=hash.getBytes().toArray();
      byte[] proof=PqValidatorSignature.sign(PqSeal.voteKey,PqSeal.self.id().toArray(),0,
          PqSeal.chain,PqSeal.domain,type,height,round,digest).encode();
      ByteBuffer record=ByteBuffer.allocate(SIZE).putLong(height).putInt(round).put(digest).put(proof).flip();
      Path temp=Files.createTempFile(dir,"pending-",".tmp");
      try{
        try(var data=FileChannel.open(temp,WRITE)){
          while(record.hasRemaining())data.write(record);
          data.force(true);
        }
        Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        sync(dir);
      }finally{Files.deleteIfExists(temp);}
      return PqSeal.decode(Bytes.wrap(proof));
    }catch(IOException e){throw new IllegalStateException("Unable to persist QBFT vote",e);}
  }

  private static void sync(Path dir) throws IOException {
    try(var channel=FileChannel.open(dir,READ)){channel.force(true);}
  }
}
