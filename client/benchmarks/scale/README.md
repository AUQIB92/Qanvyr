# Multi-sender execution and relay results

29 December 2026. macOS arm64, Node 26.12.1, JDK 25. Core overlay SHA-256 8ebc304a31e3ac5136e55a5fded5a2bcf65fead67908a52df224570b94cdecd0. The local Besu release and source archive have no independent provenance verification. The privacy engine was excluded.

## Multi-sender execution

One separate issuer deployed AssetUnits, enrolled the recipient and authorized and funded each holder. The token workloads use one shared contract per replay. The native workload transfers one wei. All six fixtures use a round-robin sender order, the same 101 genesis accounts, 1,000 setup and warmup operations and 2,000 timed transfers. Each case ran in four JVMs per cache size with alternating cache order. Each JVM ran the six cases in sequence, varying the order between rounds. JIT warmup, scheduling and correlated measurements limit precision. The [48 measurements](results/execution.json) include state roots and transaction latency percentiles in microseconds. Final balances and per-fixture root agreement passed.

| Workload | Senders | 1 key per worker, executions/s | 128 keys per worker, executions/s | Median p95 µs, 1 → 128 |
|---|---:|---:|---:|---:|
| Native | 1 | 16,377 | 16,842 | 75.83 → 72.12 |
| Native | 10 | 13,103 | 14,562 | 102.12 → 90.79 |
| Native | 100 | 10,507 | 14,429 | 114.92 → 91.35 |
| ERC-20 | 1 | 12,939 | 13,342 | 93.17 → 90.81 |
| ERC-20 | 10 | 9,948 | 11,348 | 131.44 → 117.04 |
| ERC-20 | 100 | 8,881 | 10,586 | 143.67 → 124.46 |

These are medians for JDK SUN ML-DSA-65 in the in-memory execution harness. The rate includes batched state persistence, while per-transaction latency excludes batch persistence. One sender uses the same last-key fast path in both modes. Small one-sender differences should be treated as variation.

PQ_TX_KEY_CACHE accepts 1 through 128 and defaults to 1. Higher settings retain additional parsed public keys per verifier thread. The lookup hint is followed by complete DER comparison. The cache holds no authorization, signature decisions or registry versions. The two providers at both capacities matched the 18 state checkpoints. Additional tests covered lookup-hint collisions, wrong keys, eviction, reload, and rejected sizes 0 and 129. Keep the default pending memory and concurrency tests on representative hosts.

## Encrypted bandwidth

[Encrypted measurements](results/encrypted.json) cover 20 batches of 100 transactions sent in each direction per workload. Each peer sent the same sequence, for 40 total frames per mode. Two JVMs used the real PeerGate and TLS handlers over pipes. Receivers checked every decoded frame byte for byte. Counts include handshake traffic through delivery. They exclude RLPx framing, TCP/IP and gossip fanout.

| Senders | Native TLS savings | ERC-20 TLS savings |
|---:|---:|---:|
| 1 | 21.67% | 4.92% |
| 10 | 31.13% | 28.68% |
| 100 | ~0% | ~0% |

The opt-in encoder now extends exact matches up to 256 bytes before each key and 16 bytes after. It considers frames whose stock Snappy size is at least 63% of raw size, down from 72%. This lets it reuse identical calldata on the single-sender ERC-20 fixture. It still verifies reconstructed bytes and discards any candidate that fails to shrink the stock payload. No cross-frame cache or receiver change is required.

The [codec measurements](results/relay.csv) include 1, 10, 100 and 200 transfer batches. With 100 senders in 200-transfer batches, ERC-20 compressed payload fell by 17.63%. A 100-transfer batch with 100 unique senders has no repeated key. Do not delay delivery to fill a larger batch on this evidence alone. The codec adds CPU cost. At ten senders and 100 ERC-20 transfers per batch, cumulative time across 20 batches was 7.331 ms versus 0.722 ms for stock compression. The fixed recipient and amount favor compression. The thresholds were tuned on similar fixtures. Test variable recipients, values, mixed calldata and real batch distributions before enabling by default.

## Sustained load and failure scope

The [60.139-second run](results/soak.json) completed 263 consecutive 100-sender ERC-20 cycles in a single 512 MiB JVM with SUN and cache size 128. Each cycle recreated its in-memory world and replayed the same signed data. There were 789,000 total executions, including 526,000 timed transfers. All cycles reached the same root and expected token balance. First and last 25-cycle median timed rates were 13,084 and 13,258 executions/s. This short repeatability test does not establish long-term memory stability, throughput on a growing chain or network TPS.

The separate [five-process check](results/relay.json) counted 4, 3, 2, 3 and 4 distinct valid commit seals through validator crashes and restarts. The network preflight failed with EPERM on 127.0.0.1 port 18600. The live driver passed simulated RPC tests only.

## Reproduce from client/

```bash
bash run-local.sh pq-build
bash run-local.sh pq-scale runs/pq-build-5oNgRs runs/scale-1TS0jU
bash run-local.sh pq-qualify runs/pq-build-5oNgRs --relay runs/scale-1TS0jU/{native-10,token-10,native-1,token-1,native-100,token-100}
npm test
```

Replace the build directory with a freshly generated core build if needed. Omit the last directory argument of pq-scale to generate fresh fixtures in the printed output directory. Use that directory as the input prefix for pq-qualify. PQ_SOAK_SECONDS sets the offline duration from 1 to 3600. Keep runs private.

For a host with free lab ports and loopback access, run the following from client/.

```bash
PQ_SCALE_SENDERS=10 PQ_SCALE_SECONDS=60 bash run-local.sh pq-scale-live
```

This launches fresh networks sequentially with relay off and adaptive. Both use SUN with 128 cached keys per worker. Choose 1, 10 or 100 senders. Each network runs native and shared ERC-20 phases for at least the requested seconds each. The harness signs and submits batches of 100, checks receipts, compares block hashes and state roots across four validators and an observer, and checks recipient balances on all five nodes. Each completed network writes scale-live.json in its own run directory. Observed throughput includes signing, serial RPC, polling and synchronization. The live test uses a fixed issuance cap and fails if supply runs out before the time target.
