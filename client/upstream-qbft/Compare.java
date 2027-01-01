// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.consensus.qbft.core.validation;

import java.util.List;
import org.apache.tuweni.bytes.Bytes32;
import org.hyperledger.besu.consensus.common.bft.ConsensusRoundIdentifier;
import org.hyperledger.besu.consensus.common.bft.payload.SignedData;
import org.hyperledger.besu.consensus.qbft.core.payload.CommitPayload;
import org.hyperledger.besu.cryptoservices.NodeKey;
import org.hyperledger.besu.cryptoservices.NodeKeyUtils;
import org.hyperledger.besu.datatypes.Hash;
import org.hyperledger.besu.ethereum.core.Util;

public class Compare {
  public static void main(String[] args) {
    var member = NodeKeyUtils.createFrom(Bytes32.fromHexStringLenient("0x1"));
    var other = NodeKeyUtils.createFrom(Bytes32.fromHexStringLenient("0x2"));
    var members = List.of(Util.publicKeyToAddress(member.getPublicKey()));
    var proposal = Hash.fromHexStringLenient("0x1");
    var digest = Hash.fromHexStringLenient("0x2");
    var round = new ConsensusRoundIdentifier(12, 3);
    var validator = new CommitValidator(members, round, proposal, digest);
    for (int mask = 0; mask < 64; mask++) {
      NodeKey author = (mask & 1) == 0 ? member : other;
      NodeKey signer = (mask & 2) == 0 ? member : other;
      var sealHash = (mask & 4) == 0 ? digest : proposal;
      var seal = signer.sign(Bytes32.wrap(sealHash.getBytes()));
      var actual = new ConsensusRoundIdentifier(12 + ((mask >> 3) & 1), 3 + ((mask >> 4) & 1));
      var payload = new CommitPayload(actual, (mask & 32) == 0 ? proposal : digest, seal);
      var signed = SignedData.create(payload, author.sign(Bytes32.wrap(payload.hashForSignature().getBytes())));
      boolean accepted = validator.validate(signed);
      if (accepted != (mask == 0)) throw new AssertionError("Unexpected result for " + mask);
      System.out.println("CASE " + mask + " " + accepted);
    }
  }
}
