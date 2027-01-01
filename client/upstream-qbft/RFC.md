# Cryptographic agility for permissioned QBFT validator authentication

## Feature overview

Allow a permissioned QBFT network to choose how validators authenticate votes and commit seals. Begin by isolating commit seal verification behind a package-private interface with the existing recovery implementation as the sole production path. Consider an experimental ML-DSA profile only after agreeing on explicit validator identities, historical key lookup and compatibility rules.

## Rationale

A QBFT commit contains an authenticated message and a seal over a separate commit digest. Today the validator recovers an address from the seal and compares it with the message author. Signatures verified using an explicit public key require a trusted association between the validator and its key. A useful common operation is “does this seal authenticate this author for this commit?” Permissioned network operators could evaluate additional schemes while retaining existing validator addresses and quorum logic.

## First review decision

Would maintainers accept a package-private verifier in qbft-core, or prefer a design that spans the shared BFT message and block verification paths from the outset? The accompanying patch limits the first diff to CommitValidator and its tests. It adds no public API, configuration, dependency or alternative production algorithm. It is independently reversible.

## Design

1. Keep membership, round and proposal digest checks in CommitValidator. Supply the authenticated author, checked payload and expected commit digest to the verifier. Preserve existing null recovery handling and author comparison. The payload still contains SECPSignature. No ML-DSA bytes can enter this path.
2. Before enabling another algorithm, separate scheme-specific proof decoding from the consensus payload. Require explicit, bounded encodings with known-answer and rejection vectors. Address outer SignedData authentication, signing through NodeKey or another signer, block creation, block import, historical replay and cross-client interoperability together. A node must enforce the same rules for a live commit and its corresponding final block.
3. Start experiments on a fresh, explicitly configured chain with a fixed validator set. Pin one public key per validator and scheme in consensus configuration. Commit the configuration to network identity. Reject unknown, duplicate and missing bindings at startup. Use the parent-state validator snapshot for verification. Require a separate specification for rotations and historical key retention before supporting dynamic membership.
4. Define a canonical versioned signing transcript per message purpose that binds chain domain, validator identity, height, round and the correct digest. Publish exact encodings and independent vectors before enabling a profile. Select the scheme deterministically by chain rules. Reject mixed proofs and prohibit fallback. Unmodified chains continue to use their original byte encodings and signed preimages.
5. Retain one vote per validator and existing quorum thresholds. Benchmark worst-case block sizes, repeated verification during round changes, peer queues and full sync before choosing limits. Any caching must bind the scheme, key version, author, transcript and proof and have bounded memory.

## Potential risks

- Divergence between live validation and block import could split a network. Test every profile through both paths including observer replay and validator restart.
- A correct seal does not establish the outer message author. Until both are verified with the selected scheme the protocol cannot claim post-quantum validator authentication.
- Larger seals increase bandwidth and verification costs. Measure commit, round change and catch-up separately. Enforce size limits before allocation and verification.
- Signer recovery after a crash must preserve anti-equivocation state. Exercise durable signing state and backup recovery before deployment.
- A premature abstraction may hinder later codec work. If maintainers prefer, land the distinct-digest regression test alone and defer the interface to the first additional implementation.

## Out of scope

Public Ethereum transaction formats, validator set governance, peer transport, key custody deployments, application compliance, privacy, and changes to existing chain rules. No new transaction type or consensus activation is requested.

## Evidence and acceptance gates

A local 26.12.1 differential harness exercised 64 combinations of author membership, seal signer, signed digest, height, round and proposal digest. The shipped validator and candidate matched the expected result in every case. Separate checks exercised verifier arguments, rejection and ordering. These are local ECDSA checks. Upstream Gradle tests, current main compatibility and independent review remain pending.

For a future experimental network, publish a reproducible four-validator plus observer matrix with identical machine limits and transaction traces. Measure finality p50/p95/p99, CPU, heap, bytes per block, storage and sync rate. Include a validator outage, round changes, a 2–2 partition with no finality, recovery, fresh replay and a 24-hour run. Require identical finalized hashes across honest nodes and no conflicting signed votes. Report failures and raw anonymized results.
