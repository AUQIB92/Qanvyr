// SPDX-License-Identifier: Apache-2.0
package org.hyperledger.besu.consensus.qbft.core.validation;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.tuweni.bytes.Bytes32;
import org.hyperledger.besu.consensus.common.bft.ConsensusRoundIdentifier;
import org.hyperledger.besu.consensus.common.bft.payload.SignedData;
import org.hyperledger.besu.consensus.qbft.core.payload.CommitPayload;
import org.hyperledger.besu.cryptoservices.NodeKeyUtils;
import org.hyperledger.besu.datatypes.Hash;
import org.hyperledger.besu.ethereum.core.Util;

public class VerifyBoundary {
  public static void main(String[] args) {
    var key = NodeKeyUtils.generate();
    var author = Util.publicKeyToAddress(key.getPublicKey());
    var round = new ConsensusRoundIdentifier(5, 1);
    var proposal = Hash.fromHexStringLenient("0x10");
    var commit = Hash.fromHexStringLenient("0x20");
    var seal = key.sign(Bytes32.wrap(commit.getBytes()));
    var payload = new CommitPayload(round, proposal, seal);
    var message = SignedData.create(payload, key.sign(Bytes32.wrap(payload.hashForSignature().getBytes())));
    var calls = new AtomicInteger();
    CommitValidator.CommitSealVerifier verifier = (actual, body, digest) -> {
      if (!actual.equals(author) || body != payload || !digest.equals(commit)) throw new AssertionError();
      calls.incrementAndGet();
      return false;
    };
    var members = List.of(author);
    if (new CommitValidator(members, round, proposal, commit, verifier).validate(message)
        || calls.get() != 1) throw new AssertionError("rejection not propagated");
    for (var guarded : List.of(
        new CommitValidator(List.of(), round, proposal, commit, verifier),
        new CommitValidator(members, new ConsensusRoundIdentifier(5, 2), proposal, commit, verifier),
        new CommitValidator(members, round, commit, commit, verifier))) {
      if (guarded.validate(message) || calls.get() != 1) throw new AssertionError("validation order");
    }
    System.out.println("Verifier inputs, rejection and three validation guards passed.");
  }
}
