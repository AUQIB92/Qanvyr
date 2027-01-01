# PQC Besu v3: native state-bound account authentication (experimental)

Target: a fresh, isolated London/QBFT chain (chain ID 73991), Besu 26.12.1 pinned to fd5c6b04693880e79d4331ec2adc9e338b3d41fb. This is a PQ-only transaction profile; QBFT and transport are unchanged. It is a classpath overlay and reproducible patch inventory, not an audited full client release. No public-chain compatibility or activation of v2 is implied. Keep the original 0x71 vectors immutable.

## Wire and signatures

Private EIP-2718-shaped type byte `0x72`, followed by exactly RLP([sender20, bodyBytes, network32, keyVersion, operation, currentSPKI, replacementSPKI, authorizationProof, replacementProof]). `bodyBytes` is canonical RLP([chainId, nonce, priorityFee, maxFee, gasLimit, destinationOrEmpty, value, calldata, []]). Integers are minimal unsigned RLP scalars; nonce/gas/key version are bounded at uint64. The network discriminator is a nonzero 32-byte value from genesis. Only ML-DSA-65, canonical DER SubjectPublicKeyInfo, 3309-byte proofs; no nonempty access lists. The wire is capped at 150000 bytes, SPKI at 4096 bytes per key, each proof at 3309 bytes. Decode and canonical re-encode must agree byte-for-byte. The fixed type/context identifies the ML-DSA-65 suite; scheme agility would require a separately reviewed version.

For all operations sign canonical RLP([ASCII `BesuLab/Tx/v3`, ASCII role, byte 0x72, sender20, bodyBytes, network32, keyVersion, operation, currentSPKI, replacementSPKI]). The roles are `authorize` (current/bootstrap key) and, only for rotation, `replacement-possession` (new key). The signed body binds nonce, chain ID, fees, gas, destination/creation flag, value and calldata. The entire wire including proofs is hashed for transaction identity. No SECP proof is on the wire; the experimental class retains an internal placeholder for compatibility with upstream Java structures. JSON-RPC transaction results omit misleading `r`, `s`, `v`, `yParity` and expose `pqKeyVersion`, `pqOperation`, `pqNetwork`, `pqKeyCommitment`.

| Opcode | Rules |
| --- | --- |
| 0 SEND | Active version >0, active commitment matches current SPKI; normal CALL or CREATE, no registry destination and no replacement fields. |
| 1 ENROLL | Version 0, nonce 0, derived fresh sender address, unused key and no existing version/commitment; put funds at the derived address first. Destination registry, value and data empty, replacement fields empty. The ordinary transaction nonce and fee rules apply. |
| 2 ROTATE | Active version >0 and <2^64-1, current key approval plus replacement possession, replacement unused and distinct; destination registry, value and data empty. |

Activation is immediately after the successful operation in block order. Unlike the earlier offline reference rotation proposal, rotation does not sign the exact block height (which cannot be known by an external signer); nonce, version, operation and network bind replay protection. Store the executing height as state. The address and ordinary Ethereum account nonce/balance are retained; a new key need not derive the old address. No administrator override, re-enrollment of an existing address or historical-key reuse. No historical-chain migration.

## Authenticated storage

The protocol registry is the fixed address `0x000000000000000000000000000000000000f071` with genesis nonce 1, code 0x00 (STOP), and state slots below. Registered account addresses are derived from the low 20 bytes of Keccak-256(RLP([ASCII `BesuLab/Address/v3`, literal scheme byte 0x00, initial SPKI])), excluding addresses 0–0xffff. Registry nonce/code prevent ordinary CREATE collision and code replacement in the London profile; STOP cannot execute writes or SELFDESTRUCT. Internal calls can transfer funds, but cannot modify registry storage. Direct ordinary SEND to the registry is rejected. No local file or compiled key table is consulted at validation time.

For `name` and `id`, `slot = Keccak-256(RLP([ASCII BesuLab/Registry/v3/name, id]))`; the network is the exception, using Keccak-256(ASCII `BesuLab/Registry/v3/network`).

| Slot name | id | Value |
| --- | --- | --- |
| network | none | nonzero network discriminator |
| version | holder address20 | uint64 version (0 absent) |
| commitment | holder address20 | Keccak-256(canonical active SPKI) |
| height | holder address20 | execution/activation height (0 genesis) |
| used | 32-byte public key commitment | 1 for every previously used key |

All values are stored as UInt256 in the ordinary authenticated Ethereum storage trie. Thus standard state-root and storage-proof machinery applies, not a separate mutable registry file. The public key is carried in every transaction to avoid storing large SPKI values in state. Genesis generation requires proof of possession through `genesisRegistry` (see `../registry.js` for its signed manifest format); independently review, distribute and pin the resulting genesis hash. Nodes trust their genesis config; validation of the external genesis manifest is performed before genesis construction, not re-run on every node startup.

## Integration points

`patch.py` generates and checks `besu.patch` against the pinned source. It adds type/codec and transaction metadata handling, stateless proof verification and gas accounting, state validation before state mutations in MainnetTransactionProcessor, and atomic registry writes only on success. It disables parallel block processing for blocks containing the private type to ensure state-dependent operations run in order. The pool validates against the selected head state and rechecks queued bindings on committed head/reorg events; layered pools remove stale transactions, unsupported pools clear on staleness. Block execution independently checks each transaction's exact pre-state; a stale transaction cannot authorize an action even if there is an admission race. The transaction base JSON-RPC result now distinguishes the PQ proof variant.

Experimental extra intrinsic gas: 25000 + 4 × bytes of metadata, plus 100000 for ENROLL or ROTATE. Calibrate against CPU, wire and four storage writes; no performance claim. The used-key index grows with every successful registration/rotation; bound by transaction cost, not a retention limit. Full security, race/resource-exhaustion, state snapshot/restore and proof verification reviews remain necessary. London is the only qualified offline fork; do not enable upgrades or use these binaries for real assets.

## Evidence and qualification

`npm run v3:offline:local` compiles Java overlay classes against the local release jar set, compares generated patch bytes to the saved patch, and runs independently signed positive/negative Node fixtures through the actual Besu transaction decoder, MainnetTransactionProcessor and persisted in-memory Ethereum state tries. Forest is rebuilt and replayed twice, and Bonsai independently replayed. State roots must match at every execution checkpoint. Cases include classical-only rejection, wrong network, CREATE/CALL, dual proofs, replacement/old-key rejection, stale pending binding, replay, key reuse, unregistered send, enrollment, duplicate enrollment, canonicality, and RPC metadata. Invalid transactions do not change the resulting state root. CALLER and ORIGIN are the same holder before and after rotation. This is direct transaction execution, not full block import or QBFT finality.

`run-local.sh smoke` runs the four validators and fresh FULL observer, submits the above lifecycle over RPC, checks stale queued removal, compares registry and contract state before/after rotation, tests restart with a surviving quorum, and compares historical heights and final roots after the observer catches up. `full-local` waits for 10000 blocks on the unverified local release (development evidence only); `full-source` uses the pinned Git/source build. Both require local TCP access. At 2 seconds/block, 10000-block generation alone takes about 5 hours 33 minutes, excluding restart and replay. Results only appear after successful end-to-end checks; don't equate command availability with passed qualification. Keep runs/ private: live runs contain disposable validator secrets.

### Extended offline evidence

The separate `BlockReplay.java` exercises actual `AbstractBlockProcessor`, `DefaultBlockchain`, Forest archive and canonical serialized block bodies. It constructs a history, starts an independent world and chain, reads each block from RLP, checks transaction root, cumulative gas, receipt root, logs bloom and final state root, and tests an invalid stale-key block. `--full` repeats for 10000 blocks, with 100 periodic post-rotation signed calls in addition to the six lifecycle transactions. This is offline London execution replay with synthetic headers, **not** validation of QBFT seals, live gossip, wall-clock block generation or 10,000-block peer sync. Old/new registry proof values are obtained from historical state roots; verification reconstructs the account and storage trie lookups solely from hashed proof nodes and rejects a missing root node. `PoolConformance.java` uses the actual layered pending transaction pool: a future-nonce old-key entry remains after normal nonce cleanup, PQ-specific revalidation removes it, and a new-version entry remains. The full asynchronous RPC/gossip event behavior is still part of live qualification. Admission and head-event registry revalidation are serialized to eliminate missed scans caused by admission racing the event; this reduces parallel pool admission throughput pending benchmarking.

Run `bash run-local.sh offline-full` to reproduce the full offline qualification test. No sockets are used. Run `bash run-local.sh smoke` in a normal Terminal to perform the separate live smoke trial.
