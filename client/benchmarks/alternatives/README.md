# PQC-BESU signature and relay experiments

29 December 2026 · macOS arm64 · Temurin 25.0.5.1+2 · Bouncy Castle 1.86

Keep ML-DSA-65 as the baseline. Evaluate the JDK verifier first. Test compact relay independently of the verifier. These experiments only write benchmark files. They leave the network, transaction rules, QBFT, privacy engine and RWA applications alone.

## A. Same signatures, two implementations

| Workload | BC executions/s | JDK executions/s | Gain | BC → JDK p95 µs |
|---|---:|---:|---:|---:|
| Native | 8,706 | 10,755 | 23.5% | 173.94 → 127.85 |
| ERC-20 | 6,460 | 8,072 | 25.0% | 215.67 → 170.73 |

Medians over four fresh JVMs per provider per workload, alternating order. Each replay used the same 1,000 warmup and 2,000 measured signed transfers. The experimental class retains BC canonical SPKI validation, converts to a SUN key on cache miss, checks the encoding and uses SUN for verification. The single-sender fixture favors the existing one-entry key cache. Test a rotating sender set before choosing a provider. All four paired rates favored SUN in each workload. Tail latency varied, including a slower SUN p99 in the first native run.

The existing Execution harness measures decoding, validation, execution, updates and in-memory persistence every 100 transactions. Per-transaction latency excludes batch persistence. Both variants matched final balances, roots, gas and sizes per workload. StateConformance also matched 18 checkpoints across historical replay and Bonsai/Forest plus decoder rejections. This is limited evidence of interoperability. Before any deployment compare both implementations on independent standard vectors and malformed encodings, multiple architectures and mixed-validator replay. Stop on any disagreement. Never retry a rejected signature with another provider.

The figures exclude gossip, consensus, disk durability and finality. At an illustrative 30M gas limit and two-second blocks, floor(30M / 67,316) / 2 gives 222.5 native transfers/s. At 87,501 gas the ERC-20 ceiling is 171/s. Faster verification adds headroom. Changing the gas schedule requires separate resource and consensus testing.

## B. Alternative signatures

| Provider and scheme | DER key bytes | Signature bytes | Sign µs | Verify µs |
|---|---:|---:|---:|---:|
| BC ML-DSA-44 | 1,334 | 2,420 | 101.50 | 31.67 |
| BC ML-DSA-65 | 1,974 | 3,309 | 168.29 | 50.38 |
| JDK SUN ML-DSA-65 | 1,974 | 3,309 | 82.38 | 30.38 |
| BC ML-DSA-87 | 2,614 | 4,627 | 207.00 | 83.08 |
| BC Falcon-512 | 915 | 655 | 174.33 | 18.58 |
| BC Falcon-1024 | 1,811 | 1,271 | 342.67 | 37.58 |
| BC SLH-DSA-SHA2-128f | 50 | 17,088 | 16,662.42 | 1,046.38 |
| BC SLH-DSA-SHA2-192f | 66 | 35,664 | 27,607.62 | 1,499.50 |

Medians of three JVM medians. Falcon sizes vary. Each fork rotates test order, generates one key per scheme and reuses initialized JCA objects. Each trial signs a fresh random 32-byte message and verifies it. One changed message per suite per fork must fail. 1,000 measured trials after 250 warmups, or 80 after 20 for SLH-DSA. No key generation or DER parsing in timings. The JDK signing result is illustrative for Java signers. The client uses Node. See [raw data](results/suites.csv).

ML-DSA-44 reduces key plus signature by 1,529 bytes but changes the NIST category from 3 to 2. Falcon-1024 is the compact experimental contender for validators where keys are already known. Three signature payloads would total about 3,813 bytes versus 9,927 at ML-DSA-65, before framing. That is a size estimate only. BC Falcon is not a finalized FN-DSA interoperability profile. SLH-DSA merits evaluation for infrequent offline approvals if algorithm diversity matters.

## C. Compact relay without changing signed bytes

The v3 registry stores a commitment. Each 0x72 SEND includes the full 1,974-byte DER key. We measured RLP lists of opaque transactions with xerial Snappy 1.1.10.12. The dictionary replaces field 5 with a one-byte index and sends each unique key once per batch. A second model sends a 32-byte Keccak reference and assumes the receiver already has every key. Both decoders reconstruct each original envelope byte for byte. Snappy round trips are also checked. No live peer protocol was installed.

| Batch | Raw dictionary savings | Dictionary after Snappy | Perfect cache after Snappy |
|---|---:|---:|---:|
| Native, one sender, 20 × 100 | 36.25% | 22.70% | 23.96% |
| ERC-20, one sender, 20 × 100 | 35.77% | 5.82% | 7.04% |
| 10 senders, 10 × 10 | −0.03% | −1.05% | 35.51% |
| 10 senders, 1 × 100 | 32.96% | 32.64% | 36.15% |
| 100 senders, 1 × 100 | −0.02% | 0.23% | 36.40% |

Savings use the baseline with the same compression. The last three rows use fresh synthetic signed transfers in round-robin order. Single batches are illustrative. The warm model excludes cache provisioning, misses and control messages. Packet headers, actual peer traffic, codec CPU and propagation delay remain unmeasured. Relay alone saves no gas or canonical storage. See [byte counts](results/packing.csv).

## D. Research proposal and decision criteria

Can a validator choose a relay format using only batch size, unique key count and acknowledged peer cache entries, and approach the smaller of the compressed formats without compressing twice?

1. Begin with a negotiated transport capability. Keep ordinary full envelopes as the default and the only format for enrollment and rotation. Compare full Snappy, per-batch dictionary and acknowledged references against an offline oracle that counts both compressed sizes.
2. Scope a bounded cache by network, suite and key commitment. Verify key hashes and reconstruct the canonical envelope before normal signature and registry checks. A cache hit never authorizes a transaction. Limit expanded bytes, index counts, CPU and outstanding requests. On a miss request the full envelope once with a deadline. Avoid waiting to fill batches.
3. Evaluate on the four-validator plus observer testbed with cold restarts, evictions, rotation, one validator offline and varied sender distributions. Count all control traffic. Measure CPU, memory, bytes per finalized transaction and p99 propagation and finality. Compare against the baseline with identical traces. Reject any root or acceptance divergence.
4. Proposed target for further investment is at least 15% lower total traffic on representative traces with at most 5% p99 finality regression. Predeclare the workload mix. Report negative cases. This is a research hypothesis with prior art, not an established novelty claim.

Separately, prototype dormant validator key registration with proof of possession, a fixed activation height, explicit suite IDs in signed domains, and historical verification by epoch. Preserve the active quorum rules through activation. Require rehearsal across restarts and round changes before enabling. A stateful hash signer also needs crash-safe signing index management across replicas and restores. VoteStore alone does not supply that.

## Transition references

- [Ethereum EIP-8450](https://eips.ethereum.org/EIPS/eip-8450) separates validator registration from duty activation. [EIP-8355](https://eips.ethereum.org/EIPS/eip-8355) covers EVM precompiles. [EIP-8288](https://eips.ethereum.org/EIPS/eip-8288) proposes proof aggregation. These are proposals.
- [Solana SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md) retains inline keys for stateless verification. See its [registry protocol](https://github.com/solana-program/pq-key-registry/blob/main/docs/PROTOCOL.md) and [roadmap](https://solana.com/news/solana-accelerates-post-quantum-roadmap-to-february-including-consensus).
- [leanSig](https://github.com/leanEthereum/leanSig) is an unaudited research implementation. [NIST](https://csrc.nist.gov/Projects/Post-Quantum-Cryptography) tracks Falcon standardization. [Additional candidates](https://csrc.nist.gov/News/2026/nist-advances-9-candidates-to-the-3rd-round-of-pqc) include MAYO and SQIsign.
- [Comparative DLT paper](https://www.mdpi.com/2413-4155/8/11/340) motivates measuring both verification and bytes. Its liboqs measurements and block models use different conditions and cannot rank these Java builds directly.

## Reproduce from client/

The table above used the prototype with base overlay SHA-256 393128ba59338c25b4109564e4199db5dacd9e3387d304be614ea38f6cff875a. The updated harness tests the integrated JAR directly and verifies provider selection in a separate JVM. The integrated overlay SHA-256 is a635941da2fc90daf7e6ed88ac154e7f84f57359bfe1967236bdd0017b54afde. Paths below identify this checkout. Replace them if regenerating fixtures using the parent benchmark instructions. JDK 25, Python 3, Node with ML-DSA, ethers and the Besu libraries are required.

```sh
bash benchmarks/alternatives/run.sh
python3 benchmarks/alternatives/replay.py runs/pq-build-zrlGwa/pq-besu.jar runs/v3-offline-mDI1Zx runs/comparison-0o9wAC runs/comparison-9KwWV1
node benchmarks/alternatives/packing.mjs runs/comparison-0o9wAC runs/comparison-9KwWV1
```

The first two commands print new output directories. The third prints CSV. [Execution runs](results/execution.csv), [BC checks](results/BC.log) and [SUN checks](results/SUN.log) record this run. Keep generated classes outside live Besu classpaths.

## Integrated build verification

The [16 packaged-JAR runs](results/integrated.csv) used the same workloads and order as section A. Median native execution rose from 8,537 to 10,948 per second (+28.2%). ERC-20 rose from 6,760 to 8,210 (+21.4%). Both provider logs matched the original conformance log byte for byte. Every final state root matched the prototype for its workload. The harness checks provider identity, the default, unsupported settings, wrong keys and messages, truncated signatures and keys, and returning to the initial key after a cache miss.
