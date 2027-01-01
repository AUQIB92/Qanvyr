# PQC-Besu consensus and peer security implementation plan

The original proposal below predates the [v4 implementation](v4/README.md). The implemented fresh-chain profile uses fixed identities, a genesis file digest and TLS exporter authentication. The profile documentation supersedes the proposed wire formats and historical status below. Live qualification remains pending.

## Historical design notes

Status: implementation in progress. `toolchain/source/crypto/algorithms/.../PqValidatorSignature.java` now defines a bounded ML-DSA-65 envelope and transcript verifier. It is not yet wired into QBFT or peer transport. The v3 transaction overlay described in `v3/PROTOCOL.md` is independent and does not change validator signatures or DevP2P.

## Security objective

For a chain activated at a configured block, every validator identity, QBFT message, commit seal, peer handshake, and authenticated transport record must be verified using the configured post-quantum suite and a chain-bound key. No acceptance path may fall back to secp256k1 after activation. Pre-activation historical blocks remain verifiable under the explicitly configured legacy rules. A mixed-mode network must fail closed unless a precise activation and dual-verification policy is configured.

## Suite and identity profile

Initial profile: ML-DSA-65 (FIPS 204) for validator and peer authentication, plus ML-KEM-768 (FIPS 203) for session key establishment. Use a vetted provider with pinned version and provider self-tests; avoid implementing either primitive in project code. Transport encryption uses an established AEAD (AES-256-GCM or ChaCha20-Poly1305) with HKDF-SHA-384 key derivation and transcript-bound keys. Suite IDs are immutable numeric assignments in the chain configuration. SLH-DSA may be considered in a later profile after large-signature throughput and wire limits are measured.

Every public identity is a canonical DER SubjectPublicKeyInfo with a bounded length. Its identifier is `keccak256("PQC-BESU/validator-id/v1" || chainId32 || suiteId16 || spki)`. Genesis binds validator ID, suite ID, SPKI hash, and activation height. A node must prove possession during genesis-manifest validation. Secret keys are external to the chain database and supplied by a signer/HSM interface; no private key is placed in genesis, logs, RPC, or peer records.

## QBFT message format

Do not reinterpret or truncate `SECPSignature`. Introduce a versioned signature envelope for signed consensus messages:

`[version:u8, suiteId:u16, validatorId:32, keyEpoch:u64, signature:bytes]`

The signature input is a domain-separated canonical encoding of `["PQC-BESU/QBFT/v1", chainId, genesisHash, messageType, height, round, payloadHash, validatorId, keyEpoch]`. The message type and all QBFT coordinates are included to prevent cross-message, cross-chain, and cross-round replay. Proposals, prepares, round changes, and commits all use the same envelope and validator-set lookup. The payload hash remains over the canonical QBFT payload bytes. Signature bytes are size-checked before crypto work; unknown suites, noncanonical keys, wrong epochs, and mismatched validator IDs are rejected before state-machine delivery.

Commit seals and `extraData` require a versioned encoding with the signature envelope. Existing QBFT extraData decoding and JSON-RPC methods cannot continue to recover a validator address from ECDSA. Add explicit validator identity lookup and version-aware decode/encode. Historical headers use the legacy codec only below activation. After activation, legacy seals are invalid. Fork configuration must make the activation height and profile part of the chain identity.

## Peer authentication and transport

Do not describe an ML-DSA signature alone as a PQ-secure transport. Authentication must bind both parties and establish fresh session keys. Define a new negotiated RLPx capability/version with a transcript:

`chainId, genesisHash, protocolVersion, suiteId, initiatorNonce, responderNonce, ephemeralKEMPublicKey, encapsulation, both validator/peer identity IDs, negotiated capabilities`.

Each side signs the transcript hash with its configured ML-DSA key, verifies the peer key against explicit permissioning or validator identity policy, and derives directional AEAD keys from the ML-KEM shared secret and transcript hash. Enforce nonce uniqueness per direction, sequence numbers, replay rejection, bounded handshake states/timeouts, key confirmation, and rekey/connection lifetime limits. Discovery records are hints only; a peer is not trusted until the authenticated handshake succeeds. Legacy peers are rejected after strict activation unless a separately named, temporary compatibility mode is explicitly configured. That mode is not post-quantum secure.

Implementation must audit every authentication edge in `ethereum/p2p` including discovery records, RLPx handshake, node identity, peer permissioning, connection reuse, and protocol capability negotiation. Wrapping an already classical-authenticated RLPx session with a PQ signature does not remove the classical trust dependency.

## Required code changes

1. Complete the crypto SPI in a dedicated module: suite registry, public-key canonicalizer, signer/verifier, KEM encapsulation/decapsulation, key epoch, and bounded envelope codec. Production code must select only allowlisted provider algorithms and fail startup if self-tests fail. The current envelope is verifier-only and does not provide key generation, signing, or KEM.
2. Replace QBFT `SignedData`'s concrete `SECPSignature` dependency with an immutable signature envelope while retaining a legacy adapter for historical blocks. Update `MessageFactory`, message RLP codecs, validators, commit seals, round state, block creator, extraData, RPC and metrics. Keep consensus state-machine quorum logic unchanged and make signer identity explicit.
3. Add genesis/fork configuration for suite, validator identity records, activation height, profile version, maximum signature bytes, and legacy policy. Validate duplicate IDs/keys, malformed SPKI, missing possession proofs, and impossible quorum configuration before node startup.
4. Add the new authenticated transport negotiation and record protection in RLPx. Keep old handshakes version-gated, with explicit metrics for downgrade and rejection. Do not silently negotiate a classical fallback.
5. Add CLI/HSM signer configuration, key rotation and epoch policy, operator documentation, reproducible packaging, SBOM, provider provenance, and migration tooling. No secret material is accepted via process arguments or persisted in logs.

## Acceptance gates

| Gate | Evidence required |
| --- | --- |
| Design freeze | Independent protocol review; canonical vectors for every message type, signature envelope, handshake transcript, and key schedule; documented wire and resource bounds. |
| Crypto | FIPS 203/204 known-answer tests from the selected provider; negative and malformed-key tests; cross-provider interoperability; key custody and rotation review. |
| QBFT | Multi-validator integration across proposal/prepare/commit/round-change; Byzantine and equivocation cases; duplicate/replay/wrong-chain/wrong-height/wrong-epoch rejection; restart and historical replay; no classical acceptance after activation. |
| P2P | Active attacker and downgrade tests; transcript mutation, replay, identity mismatch, KEM failure, timeout, malformed frame, resource-exhaustion and reconnect tests; encrypted record interoperability and rekey. |
| Operations | Clean source build, reproducible artifacts, SBOM and pinned dependency provenance; metrics/alerts; backup/restore; rolling-upgrade and chain migration rehearsal. |
| Performance | Four and seven validator baselines, signature and KEM CPU, end-to-end finality, bandwidth, memory, queue saturation, and tail latency under normal and adversarial load. Publish hardware and methodology. |
| Release | Independent cryptographic and consensus audits; resolved findings; multi-operator testnet run; recovery drill; explicit threat model and versioned release policy. |

## Current blockers in this workspace

- QBFT `MessageFactory`, `CommitPayload`, `Commit`, `RoundState`, `QbftBlockCreator`, and `QbftExtraDataCodec` use `SECPSignature` and recovered secp256k1 addresses. This is a protocol-wide API and wire change, not a local signer substitution.
- `DefaultRlpxAgentFactory` supplies the existing `NodeKey` into RLPx. The current networking stack does not provide PQ identity or KEM session APIs.
- v3's `NativePQ` implementation is for transaction signatures and retains an internal secp placeholder for upstream object compatibility. It must not be reused as a consensus or peer identity implementation.
- No accepted production identity lifecycle, authenticated validator set, wire compatibility policy, signer/HSM integration, or independently reviewed transport profile exists yet.
- The repository's own client README marks G2/G3 as pending. It also records that live socket-based smoke qualification has not run in this managed environment. Offline transaction execution evidence does not qualify QBFT or peer transport.

Until these gates are implemented and evidenced, this client must be described as an experimental PQ transaction lab with classical QBFT and classical peer authentication, not as a production-ready post-quantum Besu network.
