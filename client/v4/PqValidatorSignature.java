/*
 * Copyright Hyperledger Besu Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on
 * an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 */
package org.hyperledger.besu.crypto;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.InvalidKeyException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;

import org.bouncycastle.jce.provider.BouncyCastleProvider;

/** Strict ML-DSA-65 validator signature envelope and verifier for the PQ QBFT wire profile. */
public final class PqValidatorSignature {

  public static final int SUITE_ML_DSA_65 = 1;
  public static final int MAX_PUBLIC_KEY_BYTES = 4096;
  public static final int ML_DSA_65_SIGNATURE_BYTES = 3309;
  private static final int VERSION = 1;
  private static final int VALIDATOR_ID_BYTES = 32;
  private static final int HEADER_BYTES = 1 + 2 + VALIDATOR_ID_BYTES + Long.BYTES + 2;
  private static final byte[] DOMAIN =
      "PQC-BESU/QBFT/v1".getBytes(StandardCharsets.US_ASCII);
  private static final BouncyCastleProvider PROVIDER = new BouncyCastleProvider();

  private final int suiteId;
  private final byte[] validatorId;
  private final long keyEpoch;
  private final byte[] signature;

  private PqValidatorSignature(
      final int suiteId,
      final byte[] validatorId,
      final long keyEpoch,
      final byte[] signature) {
    this.suiteId = suiteId;
    this.validatorId = validatorId.clone();
    this.keyEpoch = keyEpoch;
    this.signature = signature.clone();
  }

  /** Decode the canonical fixed-profile envelope, rejecting unbounded or noncanonical lengths. */
  public static PqValidatorSignature decode(final byte[] encoded) {
    if (encoded == null || encoded.length != HEADER_BYTES + ML_DSA_65_SIGNATURE_BYTES) {
      throw new IllegalArgumentException("Invalid PQ validator signature envelope length");
    }
    final ByteBuffer input = ByteBuffer.wrap(encoded);
    final int version = Byte.toUnsignedInt(input.get());
    final int suiteId = Short.toUnsignedInt(input.getShort());
    final byte[] validatorId = new byte[VALIDATOR_ID_BYTES];
    input.get(validatorId);
    final long keyEpoch = input.getLong();
    final int signatureLength = Short.toUnsignedInt(input.getShort());
    if (version != VERSION
        || suiteId != SUITE_ML_DSA_65
        || allZero(validatorId)
        || keyEpoch < 0
        || signatureLength != ML_DSA_65_SIGNATURE_BYTES) {
      throw new IllegalArgumentException("Unsupported or malformed PQ validator signature envelope");
    }
    final byte[] signature = new byte[signatureLength];
    input.get(signature);
    return new PqValidatorSignature(suiteId, validatorId, keyEpoch, signature);
  }

  /** Encode this envelope in its canonical fixed-width form. */
  public byte[] encode() {
    return ByteBuffer.allocate(HEADER_BYTES + signature.length)
        .put((byte) VERSION)
        .putShort((short) suiteId)
        .put(validatorId)
        .putLong(keyEpoch)
        .putShort((short) signature.length)
        .put(signature)
        .array();
  }

  /** Create a signature envelope using an externally held ML-DSA-65 private key. */
  public static PqValidatorSignature sign(
      final PrivateKey privateKey,
      final byte[] validatorId,
      final long keyEpoch,
      final byte[] chainId,
      final byte[] genesisHash,
      final int messageType,
      final long height,
      final int round,
      final byte[] payloadHash)
      throws GeneralSecurityException {
    if (privateKey == null
        || validatorId == null
        || validatorId.length != VALIDATOR_ID_BYTES
        || allZero(validatorId)
        || keyEpoch < 0
        || chainId == null
        || chainId.length == 0
        || chainId.length > 32
        || genesisHash == null
        || genesisHash.length != 32
        || payloadHash == null
        || payloadHash.length != 32
        || messageType < 0
        || messageType > 255
        || height < 0
        || round < 0) {
      throw new IllegalArgumentException("Invalid PQ QBFT signing context");
    }
    final PqValidatorSignature unsigned =
        new PqValidatorSignature(SUITE_ML_DSA_65, validatorId, keyEpoch, new byte[0]);
    final Signature signer = Signature.getInstance("ML-DSA-65", PROVIDER);
    signer.initSign(privateKey);
    signer.update(unsigned.transcript(chainId, genesisHash, messageType, height, round, payloadHash));
    final byte[] proof = signer.sign();
    if (proof.length != ML_DSA_65_SIGNATURE_BYTES) {
      throw new GeneralSecurityException("Unexpected ML-DSA-65 signature size from provider");
    }
    return new PqValidatorSignature(SUITE_ML_DSA_65, validatorId, keyEpoch, proof);
  }

  /**
   * Verify the signature against a canonical ML-DSA-65 SPKI and a fully domain-separated QBFT
   * transcript. The caller must separately check the validator ID and epoch against the active
   * validator set before accepting the message.
   */
  public boolean verify(
      final byte[] publicKeySpki,
      final byte[] chainId,
      final byte[] genesisHash,
      final int messageType,
      final long height,
      final int round,
      final byte[] payloadHash)
      throws GeneralSecurityException {
    if (publicKeySpki == null
        || publicKeySpki.length == 0
        || publicKeySpki.length > MAX_PUBLIC_KEY_BYTES
        || chainId == null
        || chainId.length == 0
        || chainId.length > 32
        || genesisHash == null
        || genesisHash.length != 32
        || payloadHash == null
        || payloadHash.length != 32
        || messageType < 0
        || messageType > 255
        || height < 0
        || round < 0) {
      return false;
    }
    if (suiteId != SUITE_ML_DSA_65) {
      return false;
    }
    final PublicKey key =
        KeyFactory.getInstance("ML-DSA-65", PROVIDER)
            .generatePublic(new X509EncodedKeySpec(publicKeySpki));
    if (!Arrays.equals(publicKeySpki, key.getEncoded())) {
      throw new InvalidKeyException("Noncanonical ML-DSA-65 SubjectPublicKeyInfo");
    }
    final Signature verifier = Signature.getInstance("ML-DSA-65", PROVIDER);
    verifier.initVerify(key);
    verifier.update(transcript(chainId, genesisHash, messageType, height, round, payloadHash));
    return verifier.verify(signature);
  }

  /** Return a defensive copy of the chain-config validator identity carried by this envelope. */
  public byte[] validatorId() {
    return validatorId.clone();
  }

  public long keyEpoch() {
    return keyEpoch;
  }

  public int suiteId() {
    return suiteId;
  }

  private byte[] transcript(
      final byte[] chainId,
      final byte[] genesisHash,
      final int messageType,
      final long height,
      final int round,
      final byte[] payloadHash) {
    final ByteBuffer transcript =
        ByteBuffer.allocate(
            DOMAIN.length + 1 + chainId.length + 32 + 1 + Long.BYTES + Integer.BYTES + 32 + Long.BYTES + 32);
    transcript.put(DOMAIN);
    transcript.put((byte) chainId.length);
    transcript.put(chainId);
    transcript.put(genesisHash);
    transcript.put((byte) messageType);
    transcript.putLong(height);
    transcript.putInt(round);
    transcript.put(payloadHash);
    transcript.put(validatorId);
    transcript.putLong(keyEpoch);
    return transcript.array();
  }

  private static boolean allZero(final byte[] value) {
    int aggregate = 0;
    for (final byte element : value) {
      aggregate |= element;
    }
    return aggregate == 0;
  }
}
