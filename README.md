<h1 align="center">
  <img src="assets/qanvyr.png" alt="Qanvyr" width="400">
</h1>

<p align="center"><strong>Post-quantum authentication for permissioned Ethereum networks</strong></p>

Qanvyr is an independent research project built on [Hyperledger Besu](https://github.com/besu-eth/besu) 26.12.1. It explores how larger post-quantum keys and signatures affect transaction processing, QBFT consensus and network traffic.

> **Research use only.** The current profile requires a fresh, isolated chain with a fixed validator set. Use disposable keys and synthetic assets. Classical RLPx still runs inside TLS.

## How it works

- **Accounts** use ML-DSA-65 signatures and a private transaction type (`0x72`). A state-backed registry lets an account rotate its key while keeping its address.
- **Validators** sign QBFT messages and commit seals with ML-DSA-65. Each validator records its latest signed votes locally to guard against conflicting signatures after a restart.
- **Peers** use hybrid X25519MLKEM768 key exchange and bind their ML-DSA-65 identity proofs to the TLS session and the chain's genesis.
- **Relay experiments** measure how much bandwidth a Snappy-compatible encoder can save when public keys repeat in a batch.

## Explore the implementation

| Component | Resources |
| --- | --- |
| Transactions | [Enrollment, transfer and key rotation](client/v3/PROTOCOL.md) |
| Consensus and networking | [v4 profile and limitations](client/v4/README.md) |
| Applications | [Node.js SDK](client/sdk/README.md) and [token example](pqc-besu-0.3/token) |
| Measurements | [Execution and relay experiments](client/benchmarks/scale/README.md) |
| Earlier prototype | [Transaction experiments and public fixtures](pqc-besu-0.3/README.md) |

## Run the client tests

Use Node.js 26 and npm. The benchmark tests load the Solidity compiler from the token package.

```sh
git clone https://github.com/AUQIB92/Qanvyr.git
cd Qanvyr
npm ci --ignore-scripts --prefix pqc-besu-0.3/token
cd client
npm ci --ignore-scripts
npm test
```

## Build from source

From the client directory, set JAVA_HOME to JDK 25 and ensure Git, Bash and Python 3 are available. The build downloads the pinned upstream source and Gradle dependencies.

```sh
bash build.sh
node v4/profile.js --source
```

The local toolchain and prepared networks referenced in lab notes are excluded. Keep the entire runs directory private because it contains signing keys and credentials. To package the SDK locally, run `node sdk/pack.mjs` from the client directory.

## Licensing

The repository retains its [MIT license](LICENSE). See individual source headers and the included [Apache License](pqc-besu-0.3/LICENSE) and [Besu notices](pqc-besu-0.3/NOTICE) for applicable component terms.
