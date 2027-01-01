# PQC-BESU v4 permissioned network candidate

Run from client/ with Node 26, the locked dependencies, JDK 25 and the Besu 26.12.1 source and release under toolchain/. The local release has no independent provenance check.

| Command | Purpose |
| --- | --- |
| `bash run-local.sh pq-build` | Compile the v3 account layer and v4 consensus and network changes. Emit a classpath overlay JAR under runs/. |
| `bash run-local.sh pq-smoke` | Generate fresh keys and genesis, run four loopback validators and a FULL observer with a 12-block target, then shut down. |
| `bash run-local.sh pq-full` | Use the local release with a 10,000-block target. |
| `bash run-local.sh pq-source` | Use a previously built clean pinned upstream/ checkout and distribution with a 10,000-block target. |

The live commands compile into a fresh private directory and put the classes first on the Besu classpath. The JAR requires the matching distribution and profile. Running stock Besu directly does not enable the overlay. Keep runs/ private. It contains raw disposable PKCS#8 signing keys and TLS credentials. Never deploy these lab keys. Only a completed live run writes result.json. Check the manifest, node logs, block hashes and state roots before interpreting results.

See [core benchmarks and qualification](../benchmarks/README.md) for measured execution, validator and peer checks, and deployment blockers. The core build contains no privacy engines. RWA contracts remain applications.

## Persistent local network

Run `bash run-local.sh pq-init` once to create a new network without opening sockets. Keep the printed runs/v4-... directory in place. The initializer prepares the four validator identities, observer, TLS credentials, genesis, account, launch arguments and compiled overlay. It loads every identity and configures both TLS engine roles. It writes prepared.json only after initialization succeeds.

Use `bash run-local.sh pq-start runs/v4-...` with that directory for every subsequent launch. The launcher checks the genesis digest and loopback ports and starts the five JVMs. It reports the common height every five seconds and stops the group on a block hash or state root disagreement or unexpected process exit. An unchanged height can indicate a stall. Inspect node0/process.log through node4/process.log under the network directory. Ctrl+C requests shutdown. Wait for the processes to finish before restarting. The separate pq-smoke and pq-full commands always generate new networks.

The funded operator address and transaction network discriminator are in prepared.json as sender and domain. The v3 CLI can sign with operator.pem and operator.pass supplied on stdin. Both files are stored together for local development. Anyone with access to this directory can use the account and validator keys.

### Validator signing state

Each validator records its most recent signed height, round, digest and exact envelope per message type under votes/. A file lock serializes signers using the same directory. The client verifies the previous envelope, rejects an older coordinate or conflicting digest at the same coordinate and reuses the proof for identical requests. It forces the new file and directory entry to storage before returning the proof. Keep the directory together with the matching validator key. Never reset, truncate, clone or roll back this state. This mechanism cannot detect restoration of an older valid snapshot, protect multiple copies of a key, or restore a QBFT prepared certificate across rounds. Those cases still require operational safeguards and qualification.

## Profile

Chain 73991 uses London, v3 type 0x72 transactions, four fixed validator addresses and one observer. Discovery is disabled. Every JVM uses PQ_HOME pointing to its own node directory. The public roster contains enode ID, peer ML-DSA-65 SPKI and validator ML-DSA-65 SPKI in that order. The observer has a dash in the final field. SHA-256 of the exact roster occupies genesis vanity. Distribute identical genesis bytes because the domain is SHA-256 of the exact genesis file. Whitespace changes create a different signing domain. Epoch zero only. Changing committee or keys requires a new profile. Validator voting is rejected.

The validator identifier is Keccak-256 of chain bytes 012107, 64-byte node ID and validator SPKI. Besu addresses remain the low 20 bytes of Keccak-256 of node ID. The roster supplies the mapping. The seal contains version 1, suite 1 (uint16), ID, epoch (uint64), proof length (uint16) and 3309 ML-DSA bytes. Integers use big endian. See PqValidatorSignature.java for exact transcript encoding. Types 0x12 through 0x15 bind QBFT payloads including embedded certificates. Type 0xff binds the commit digest, height and round. The same signature format is required for historical header committers. Existing QBFT quorum, signer uniqueness and proposal validation rules apply. This overlay changes shared BFT interfaces and is only for fresh QBFT chains.

SunJSSE TLS 1.3 requires X25519MLKEM768 and AES-256-GCM. Mutual TLS uses temporary EC certificates (30 days). Each endpoint also signs 48 TLS exporter bytes bound to the genesis domain, a direction byte and its enode ID using its separate ML-DSA key. The authenticated ID must match the inner RLPx identity. Classical RLPx remains inside TLS. No raw RLPx listener is configured by this profile.

## Release limits

Compilation alone provides no evidence of TLS negotiation, live finality, round changes, restart safety or full sync. Qualification still requires live positive and negative interoperability evidence, independent review, authenticated key provisioning, isolated key custody, rotation, crash and rollback qualification for validator signing state, recovery exercises, load measurements and reproducible source packaging. Restrict use to disposable private development networks.

## Transaction verifier selection

The core now reads `PQ_TX_PROVIDER` once per JVM when NativePQ initializes. Unset selects BC. Explicit choices are `BC` and `SUN` (JDK 25). Both require the same ML-DSA-65 SPKI and signature format. BC checks canonical public key encoding in both modes. The selected provider alone decides signature validity. No retry occurs. Validator seals, peer authentication, transport and wallet signing are unchanged.

For an isolated offline run from client/ use `PQ_TX_PROVIDER=SUN bash run-local.sh offline`. For a newly prepared lab network prefix the usual pq-start command with `PQ_TX_PROVIDER=SUN`. Existing prepared networks retain their compiled classes and require the default BC if they predate this feature. Never replace classes inside a running network. Keep SUN experimental until independent vectors, mixed-provider multi-node finality and diverse-sender load tests pass. See [provider replay](../benchmarks/alternatives/README.md).

## Adaptive relay

New builds support `PQ_RELAY=adaptive` for outbound compression. The default is `off`. See [qualification and live testing](../benchmarks/relay-results/README.md).

## Isolated qualification controls

Use PQ_ISOLATED_PORTS=1 for fresh v4 runs on 19600–19604 and 32600–32604.
PQ_QUORUM_TEST=1 with those ports additionally stops two disposable validators,
checks that the observer cannot provide quorum, then restarts both validators.
PQ_RELAY_TEST=1 enables a separate instrumented load and recovery exercise.
Run these one at a time. The prepared directory is never an input to the failure scripts.
Run node v4/audit-votes.mjs runs/v4-lx3JkH to check the latest durable records against
the public fixed roster. No signing keys are loaded by that auditor.
The current launchers reject PQ_PROFILE=strict because the peer pipeline still includes RLPx.
java v4/TlsCapabilities.java reports the installed SunJSSE group list only.
