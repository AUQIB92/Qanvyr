# Original v3 registry transition reference model

**Superseded for native execution:** see `v3/PROTOCOL.md` for the implemented type 0x72, state layout and nonce-bound native rotation. This document and `registry.js` preserve the earlier offline reference proposal for comparison.

Status: experimental design for review, not activated or compatible with v2. The local reference implementation is `registry.js`. Its outputs are not Ethereum account proofs, network consensus rules, or evidence of production security.

## Fresh-chain profile

- Chain ID 73991; nonzero 32-byte network discriminator independently provisioned for each genesis. ML-DSA-65 only, canonical DER SubjectPublicKeyInfo, scheme encoded as the literal byte 00.
- Address is the low 20 bytes of Keccak-256(RLP([ASCII `BesuLab/Address/v3`, scheme, initial SPKI])). Reject the zero/low reserved address range through 0xffff and any additional genesis-reserved addresses. Existing-address migration is excluded. Rotation retains the initial address.
- Integer scalars are unsigned, minimally encoded RLP byte strings (zero is empty). Other fields are RLP byte strings; labels use ASCII. The reference model bounds integer fields at uint64.
- Manifest entry: address, canonical public SPKI, proof of possession. Initial version 1, activation height 0. All genesis entries must pass the proof check before the model can be constructed. Duplicate addresses or keys fail.
- Both bootstrap and rotation proofs bind RLP([ASCII `BesuLab/Registry/v3`, chainId, network, role, address, scheme, oldVersion, newVersion, height, oldCommitment, newSPKI]). Bootstrap role is `genesis-possession`, oldVersion 0, oldCommitment empty. Rotation uses distinct roles `rotation-approval` and `rotation-possession`, proven by the current and replacement private keys respectively. Commitment is Keccak-256 of the canonical SPKI.
- Rotation increments the current version exactly by one, must bind the executing height, and becomes effective immediately at its ordered position in a block. Same-block transactions therefore need a specified ordered processing rule. The reference implementation forbids all prior key reuse and supplies no administrator recovery or late enrolment.
- Every check completes before mutation. A failed transition has no effect on the model commitment. A deterministic model commitment hashes RLP([ASCII `BesuLab/RegistryState/v3`, chainId, network, lastRotationHeight, sortedReservedAddresses, sortedRecords, sortedUsedKeyCommitments]). A record is [address, scheme, version, activeSince, SPKI, keyCommitment]. This is a test oracle only, not the final trie representation.

## Integration decision still required

Resolve the location and protection of the protocol-managed registry in Besu's authenticated world state, including a permanent reserved address and deterministic mapping of keys and metadata to storage slots. Protect it from EVM writes and collision with ordinary accounts. Define proof verification, state snapshots and pruning, reorg/replay semantics, gas/size limits, genesis canonicalization and a bounded historical-key-use index. Specify the typed transaction which binds version and network, and modify transaction pool revalidation, block import and RPC. No v3 wire type is allocated here. Do not modify or reinterpret the v2 vectors.

## Test evidence

Four Node test groups validate bootstrap/key/address checks, proof of possession, wrong domain, duplicate/invalid bindings, rotation and stable address, dual-signature tampering, stale versions and old key rejection, no key reuse, same-height ordering, backwards height rejection, deterministic commitment and unchanged commitment on failed operations. They do not exercise balances, nonces, EVM permissions, state roots or historical chain replay. Before implementing production consensus rules, review the version/ordering policy and storage proposal, resource bounds and signer workflow.
