# PQB-Post-Quantum-Blockchain
Aim of the project is to build Blockchain for Quantum Era with Light and Scalable Consensus.


## PQC-Besu

This experimental overlay for Besu 26.12.1 combines ML-DSA-65 account and QBFT signatures with hybrid TLS and peer authentication. It targets fresh, isolated permissioned networks with a fixed validator set. Classical RLPx remains inside TLS. Use disposable keys and synthetic assets only.

| Component | Resources |
| --- | --- |
| Transactions | [Enrollment, transfer and key rotation](client/v3/PROTOCOL.md) |
| Consensus and networking | [v4 profile and limitations](client/v4/README.md) |
| Applications | [Node.js SDK](client/sdk/README.md) and [token example](pqc-besu-0.3/token) |
| Measurements | [Execution and relay experiments](client/benchmarks/scale/README.md) |
| Earlier prototype | [Transaction experiments and public fixtures](pqc-besu-0.3/README.md) |

### Run the client tests

Use Node.js 26 and npm. Run these commands from the repository root. The benchmark tests load the Solidity compiler from the token package.

```sh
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

The repository retains its [MIT license](LICENSE). See individual source headers and the included [Apache License](pqc-besu-0.3/LICENSE) and [Besu notices](pqc-besu-0.3/NOTICE) for applicable component terms.
