# PQC-BESU core qualification • 29 December 2026

**Release decision: hold for network qualification.** The core candidate excludes both privacy engines. Operations 0, 1 and 2 provide signed calls, enrollment and rotation. Unsupported operations fail at decode. RWA code is only used in the optional application workload. The core build and launcher have no Rust dependency.

## Local execution benchmark

Matched Besu 26.12.1 JVMs on an Apple M6, arm64 macOS, JDK 25.0.5.1, Node 26.12.1. The stock classpath uses the original distribution, and the PQ classpath places the core overlay before the same libraries. Four fresh JVMs per profile per workload, alternating order, 512 MiB heaps. Each used 1,000 warm-up transactions and 2,000 timed transactions, one sequential sender, pre-signed, with an in-memory Forest commit every 100 transactions. Results are medians of the four JVM summaries. The transaction percentiles include decode, authorization, EVM processing and update commit. The aggregate rate also includes batch persistence. All measured operations succeeded, balances were checked, and repeated executions within each profile produced identical roots.

| Workload | Execution/s | Per-fork range | p50 µs | p95 µs | Mean wire bytes | Gas used | Gas ceiling/s |
|---|---:|---:|---:|---:|---:|---:|---:|
| Native stock | 27,588 | 26,741–28,843 | 32.9 | 56.8 | 111 | 21,000 | 714 |
| Native PQ | 8,552 | 8,439–8,707 | 97.3 | 171.4 | 5,394 | 67,316 | 222.5 |
| AssetUnits stock | 15,396 | 14,279–15,650 | 64.4 | 96.8 | 180 | 41,185 | 364 |
| AssetUnits PQ | 6,777 | 6,655–6,889 | 126.9 | 208.3 | 5,465 | 87,501 | 171 |

The ERC-20 workload deploys the same London-targeted AssetUnits code, authorizes the two accounts and issues units during warm-up. Each subsequent transaction transfers one whole unit. The benchmark validates final storage at the compiler-specified balance slot. No real assets or live accounts were used.

The ceiling is floor(30,000,000 / measured gas) divided by the two-second target. It assumes no other transactions or bottlenecks. These are local execution measurements and a gas model. Neither measures finalized network TPS. Timing excludes submission, peer traffic, voting, disk-backed persistence and contention. One sender favors repeated key lookup. The first native PQ run before the single-key cache measured 7,972/s. The subsequent run measured 8,552/s. Separate runs provide no controlled attribution of the entire difference to caching. The cache stores parsed public keys only. Every signature and active registry binding is still verified.

## External benchmarks and scope

* [Comparative Performance Analysis of NIST-Selected Post-Quantum Signature Schemes for Distributed Ledger Technology](https://www.mdpi.com/2413-4155/8/11/340) reports a median 37.5 µs for ML-DSA-65 verification. Two local trials with Bouncy Castle 1.86 measured 49.5 and 49.875 µs using a fixed 32-byte input, 1,000 warm-ups and 4,000 measured operations per trial. The QBFT seal path including decoding and transcript verification measured 55.958 and 56.125 µs. The paper used a different platform and library. No portable ranking follows.
* [Besu QBFT performance](https://lf-hyperledger.atlassian.net/wiki/spaces/BESU/pages/22156796/QBFT%2BPerformance) reports 520–645 ERC-20 TPS across four-validator Forest configurations. Our current gas schedule prevents reaching 520 TPS on this particular contract even before consensus costs. Contract, gas and network settings differ.
* [AERE benchmark methodology](https://docs.aere.network/benchmarks.html) reports a median 744 TPS in its four-node Falcon anchor experiment, with 374–1,067 TPS across nine runs. Periodic anchors, a 500 ms target and a different transaction format make this a distinct workload. Do not claim a speed lead from comparing local execution to that result.

## Reproduce from client

1. Run `bash run-local.sh pq-build`. Use the printed directory as RELEASE. The bundled source archive is unverified. For deployment review, build clean upstream using the pinned commit and use `node v4/profile.js --source` with JDK 25.
2. Run `bash run-local.sh pq-qualify "$RELEASE"`. This provisions disposable isolated keys and tests four persistent signers and a non-voting observer. A validator and an observer run the real PeerGate in separate JVMs over pipes. Tests cover encrypted bidirectional delivery, mismatched peer identity, restart idempotence, refusal of stale and conflicting votes and incorrect signature contexts. No sockets or live QBFT rounds are exercised.
3. Run `bash run-local.sh pq-bench "$RELEASE"` and `bash run-local.sh pq-bench "$RELEASE" --erc20`. The ERC-20 benchmark requires the sibling token package and its locked compiler dependencies. Each command creates a fresh results directory.
4. Use `JAVA_HOME="$PWD/toolchain/jdk25/Contents/Home" npm run v3:offline:full:local` for the 10,000-block replay. Its sparse historical transactions test consistency, not capacity.
5. Run `bash run-local.sh pq-bundle "$RELEASE"`. This produces a core-only overlay and launcher bundle with checksums. It requires the matching Besu distribution, JDK 25, Node 26 and locked runtime packages. Check the SHA256SUMS digest against the independently approved value before checking individual files. No network directories, signing credentials, application contracts or proof binaries ship in the bundle.
6. On a disposable lab network with the candidate build, `bash run-local.sh pq-observe 100` compares the last 100 common blocks on the five lab ports and checks observer receipts. It is read-only and reports included and successful transactions per elapsed block timestamp second. A quiet network cannot demonstrate maximum throughput. The managed workspace denied loopback binding and RPC connections. The observer has only been tested with simulated RPC responses here.

## Remaining release criteria

Reproduce with trusted upstream inputs, audit code and signing operations, qualify key custody and validator rollback protection, and run sustained matching stock and PQ loads across independent hosts. Include validator outage, round change, restart, resynchronization, certificate expiry, resource exhaustion, and backup restoration. Collect throughput, p95/p99 submission-to-finality, pending queue, memory, disk and peer bandwidth. Do not reduce gas charges based only on this microbenchmark. The roster is fixed, validator epoch is zero, and file-based keys need operational protection. Hybrid TLS wraps classical RLPx. Transaction authentication and transport encryption do not conceal transaction contents from network participants.

## Evidence in this checkout

* Core bundle `runs/core-bundle-46TO7x`. Two local builds produced the same overlay SHA-256 `393128ba59338c25b4109564e4199db5dacd9e3387d304be614ea38f6cff875a`.
* Native results `runs/comparison-0o9wAC/results.json` and ERC-20 results `runs/comparison-9KwWV1/results.json`. Each has an adjacent signatures.json. Preliminary native run `runs/comparison-x5a48b/results.json`.
* Historical execution `runs/v3-offline-mDI1Zx/result.json` and peer checks `runs/core-check-lyMTIC/result.json`. Keep the surrounding directories local. They include disposable credentials.

## Multi-sender load tests

See [multi-sender results and commands](scale/README.md) for the execution matrix, encrypted relay tests and five-node driver.
