# Adaptive relay qualification, 29 December 2026

Core build pq-build-Ps65lO, release manifest SHA-256 fad563976c4bc30474d2e0a5a9e8953b1616c980da856861abec04f857ae6fea.

## What changed

The v4 overlay routes outbound SnappyCompressor.compress through AdaptiveRelay. PQ_RELAY defaults to off. In adaptive mode the encoder keeps the normal compressed result, skips inputs below 10,000 bytes or above 2 MiB and skips frames already compressed below 72% of their original size. These are provisional thresholds chosen after observing these fixtures. They require validation on independent traces.

For eligible frames, the encoder finds RLP-prefixed ML-DSA-65 public keys, checks exact byte equality before referencing a previous occurrence and uses ordinary Snappy copy commands. It limits the scan to 512 matching prefixes, keeps only smaller frames and verifies decompression before selecting a candidate. The scan applies to any outgoing Snappy payload matching this pattern, including block data. No receiver cache, changes to signed bytes, consensus changes or privacy features are required. Older prepared directories retain their old classes.

## Measurements

[CSV](relay.csv) covers 2,000 measured single-sender signed transactions per workload and batch size after 1,000 warmups. Size includes RLP and Snappy, excludes RLPx and TLS headers. Every compressed payload was decoded using standard Snappy and checked byte for byte. Compression times are cumulative microseconds for the measured input, with stock always timed first. This is one local run.

| Workload | Batch | Stock bytes | Selected bytes | Reduction |
|---|---:|---:|---:|---:|
| Native | 1 | 10,782,000 | 10,782,000 | 0% |
| Native | 10 | 7,686,406 | 7,673,183 | 0.17% |
| Native | 100 | 8,880,132 | 7,075,500 | 20.32% |
| ERC-20 | 1 | 10,860,000 | 10,860,000 | 0% |
| ERC-20 | 10 | 7,341,872 | 7,332,137 | 0.13% |
| ERC-20 | 100 | 7,310,828 | 7,310,828 | 0% |

Native batches of 100 used 6.638 ms cumulative encoder time versus 0.596 ms stock across 20 batches. The additional cost averages 0.302 ms per batch. Keep disabled by default until end-to-end traffic and latency justify the cost. No improvement in chain TPS has been established.

## Failure testing

[Five-process results](relay.json) use four fresh validator credentials and one observer. A JVM sends compressed batches through a pipe harness to workers running the stock decoder path. Each worker compares the digest against the original via the harness. Real PqSeal signatures cover the batch digest at synthetic heights. Duplicate and previous-height votes are included in the count checks. Validator processes 3 and 2 are forcibly stopped and restored in that order. The restored validator 3 returns the original persisted signature. Expected distinct seal counts were 4, 3, 2, 3, 4. The harness computes threshold status. It does not run a QBFT state machine, import blocks or measure chain finality. A separate two-peer check exercised the hybrid TLS handshake and wrong-identity rejection.

## Reproduction from client/

```sh
bash run-local.sh pq-build
bash run-local.sh pq-qualify runs/pq-build-Ps65lO --relay runs/comparison-0o9wAC runs/comparison-9KwWV1
bash run-local.sh pq-relay-live
```

Substitute the freshly built directory if rebuilding. Qualification creates disposable identities. Keep the runs directory private. The live command requires free loopback ports 18600–18604 and 31600–31604. It runs sequential off and adaptive tests with fresh networks. It submits 100 native transfers, stops one validator, submits 32 more, stops a second validator, checks for a stable tip for 12 seconds after settling, restarts both and submits 100 more. It compares hashes and state roots across active nodes and checks recovered history. Each successful run writes relay-live.json inside its v4 run directory. Receipt observations include serial submission and polling delays. Actual peer batch sizes and total wire traffic need separate instrumentation.

Live status here is blocked at loopback bind with EPERM. Only the orchestration tests ran with simulated RPC. The two test modes have no live performance results.

## Encrypted transport follow-up

Core build pq-build-EvCwQ2, manifest SHA-256 31c57343130c64688ee5eeb553cef4340d1a50af7a3b3a70ce904978b829c63d. See [per-peer counters](encrypted.json). Reproduce with the pq-qualify command above using this new build.

Two isolated JVMs, a validator and an observer, used PeerGate and Netty embedded channels. Both sent the same 2,000 signed transfers in 20 ordered batches of 100 per direction. Each message carried a four-byte length and the Snappy-compressed RLP batch. Each receiver compared every decoded batch against the original. Captured encrypted record lengths matched sender counters exactly. Counts include the hybrid TLS handshake and peer authentication through delivery. Shutdown added 40 bytes per endpoint after the measurement. RLPx framing, TCP/IP, actual gossip fanout, execution and consensus are outside this experiment.

| Workload | Ordinary encrypted bytes | Adaptive encrypted bytes | Smaller frames |
|---|---:|---:|---:|
| Native | 17,813,939 | 14,195,785 | 40/40 |
| ERC-20 | 14,667,962 | 14,667,961 | 0/40 |

The native reduction was 20.31%. ERC-20 payload bytes were identical. The single byte of difference occurred outside payload compression. Encoder time here includes cold JVM initialization and instrumentation. Use the warmed codec tests above for timing.

The live harness now snapshots per-node frame counts, raw, baseline and selected Snappy bytes, smaller frames, elapsed encoder nanoseconds and successful outbound TLS bytes in each load phase and during recovery. It accounts for restarted processes by summing separate instance counters. Missing shutdown snapshots invalidate the measurement. Counts cover all peer messages in each observation window and include background traffic. Snapshots across nodes are approximate in time. Set no metrics directory on normal deployments. The lab assigns its own disposable directories.
