<h1 align="center">
  <img src="assets/qanvyr.png" alt="Qanvyr" width="370">
</h1>

<p align="center"><strong>A post-quantum permissioned blockchain research platform built on Hyperledger Besu</strong></p>

<p align="center">
  <a href="#architecture"><img alt="Consensus: QBFT" src="https://img.shields.io/badge/consensus-QBFT-2458D3"></a>
  <a href="client/v3/PROTOCOL.md"><img alt="Signatures: ML-DSA-65" src="https://img.shields.io/badge/signatures-ML--DSA--65-1669BD"></a>
  <a href="client/v4/README.md"><img alt="Transport: hybrid TLS 1.3" src="https://img.shields.io/badge/transport-hybrid_TLS_1.3-007D78"></a>
  <a href="#quick-start"><img alt="Besu 26.12.1" src="https://img.shields.io/badge/Besu-26.12.1-34476B"></a>
  <a href="#research-scope"><img alt="Status: experimental" src="https://img.shields.io/badge/status-experimental-A75A0A"></a>
</p>

<p align="center">
  <a href="#architecture">Architecture</a> ·
  <a href="#feature-highlights">Features</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="client/sdk/README.md">SDK</a>
</p>

Qanvyr lets developers study how post-quantum signatures change the cost of running a permissioned Ethereum network. It combines account authentication, validator signatures and authenticated peer connections in one experimental [Besu](https://github.com/besu-eth/besu) client. The EVM runs Solidity contracts while the client handles the new transaction format.

## Architecture

![A wallet submits a signed transaction to Besu. Four authorized QBFT validators agree on blocks and a non-voting observer replays them. Hybrid TLS protects peer links.](assets/architecture.svg)

The reference network has **four validators and one non-voting observer**. Every node runs the Besu execution layer. Genesis commits to a fixed roster of peer and validator keys. Peer discovery is disabled, and an observer can verify blocks without contributing to quorum.

## Feature highlights

| Capability | How it works |
| --- | --- |
| [Account enrollment and rotation](client/v3/PROTOCOL.md) | A private transaction type (`0x72`) supports enrollment, transfers and key rotation. An account keeps its address when its owner proves possession of a replacement key. |
| [QBFT consensus](client/v4/PqValidatorSignature.java) | Validators sign messages and commit seals with ML-DSA-65. A [persistent vote record](client/v4/VoteStore.java) helps prevent conflicting signatures after a restart. |
| [Peer authentication](client/v4/PeerGate.java) | TLS 1.3 uses X25519MLKEM768 for hybrid key exchange. A separate ML-DSA-65 proof binds each peer to its TLS session, genesis domain and node identity. |
| [Adaptive relay](client/v4/AdaptiveRelay.java) | An opt-in encoder finds repeated public keys within a batch and emits standard Snappy data. Receivers need no new decoder. |
| [Developer tools](client/sdk/README.md) | Use the Node.js SDK and ethers integration to sign transactions and call contracts. The [token example](pqc-besu-0.3/token) provides a reproducible ERC-20 workload. |

## Benchmarks

**Sender diversity changes which optimization helps.** With 100 senders, a larger public-key cache improved local native execution by 37.3%. With 10 senders, repeated keys let the adaptive encoder reduce encrypted native traffic by 31.1%. When every transaction in a batch came from a different sender, the bandwidth benefit disappeared.

### Local execution

Median executions per second by parsed public-key cache capacity. Both settings verify every signature. These are in-memory execution rates **before network propagation and QBFT finality**.

| Workload | Senders | 1 key per worker | 128 keys per worker | Change |
| --- | ---: | ---: | ---: | ---: |
| Native transfer | 10 | 13,103 | 14,562 | +11.1% |
| Native transfer | 100 | 10,507 | 14,429 | +37.3% |
| ERC-20 transfer | 10 | 9,948 | 11,348 | +14.1% |
| ERC-20 transfer | 100 | 8,881 | 10,586 | +19.2% |

Each configuration ran in four JVMs on macOS arm64 with JDK 25 and the SUN ML-DSA-65 provider. Each run used 1,000 setup and warm-up operations followed by 2,000 timed transfers. Rates are rounded from the [raw execution results](client/benchmarks/scale/results/execution.json).

### Encrypted traffic

Reduction in TLS bytes relative to stock Snappy, with 100 transactions per batch.

| Senders | Native transfer | ERC-20 transfer |
| ---: | ---: | ---: |
| 1 | 21.67% | 4.92% |
| 10 | 31.13% | 28.68% |
| 100 | ≈0% | ≈0% |

Two JVMs exchanged 40 frames per mode over pipes. Counts include TLS handshakes and exclude RLPx framing, TCP/IP and gossip fanout. The encoder uses extra CPU and remains off by default. Fixed recipients and amounts favor compression.

[Benchmark methodology and reproduction](client/benchmarks/scale/README.md) · [Raw TLS measurements](client/benchmarks/scale/results/encrypted.json) · [Relay experiments](client/benchmarks/relay-results/README.md)

## Research scope

> [!IMPORTANT]
> Use a fresh, isolated network with disposable keys and synthetic assets. The current profile retains classical RLPx inside TLS and uses EC certificates. Changing the validator committee requires a new profile. The client has not been qualified for production or live chain migration.

See the [network profile and limitations](client/v4/README.md) and the [earlier transaction prototype](pqc-besu-0.3/README.md) for the boundaries of each experiment.

## Quick start

### Run the client tests

Use Node.js 26 and npm. The benchmark tests load the Solidity compiler from the token package.

```sh
git clone https://github.com/AUQIB92/Qanvyr.git
cd Qanvyr
npm ci --ignore-scripts --prefix pqc-besu-0.3/token
cd client
npm ci --ignore-scripts
npm test
```

### Build from source

From the client directory, set JAVA_HOME to JDK 25 and ensure Git, Bash and Python 3 are available. The build downloads the pinned upstream source and Gradle dependencies.

```sh
bash build.sh
node v4/profile.js --source
```

The local toolchain and prepared networks referenced in lab notes are excluded. Keep the entire runs directory private because it contains signing keys and credentials. To package the SDK locally, run `node sdk/pack.mjs` from the client directory.

## Licensing

The repository retains its [MIT license](LICENSE). See individual source headers and the included [Apache License](pqc-besu-0.3/LICENSE) and [Besu notices](pqc-besu-0.3/NOTICE) for applicable component terms.
