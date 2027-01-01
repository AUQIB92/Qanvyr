# PQC Besu client engineering lab

**Current PQ QBFT build** — See [v4/README.md](v4/README.md) for the combined transaction, consensus and transport overlay. Use `bash run-local.sh pq-build` to compile it. The older commands below retain classical QBFT and RLPx.

Scope follows the 28 December 2026 PRD draft 0.1. Fresh chain 73991, London, four QBFT validators, full-sync observer, local RPC only. No user contract changes. This directory depends on the original sibling pqc-besu-0.3 overlay and vectors. It has its own dependency lock.

## Reproduce

Use Node 26 with native ML-DSA-65 support, npm, Git, Bash, Python 3.10+ and JDK 25. Set JAVA_HOME and put its bin directory first on PATH. Run from this directory.

~~~sh
npm ci --ignore-scripts
npm test
bash build.sh
REPLAY_HEIGHT=12 npm run g0
REPLAY_HEIGHT=12 npm run g1
npm run g0
npm run g1
~~~

The initial build requires GitHub and Gradle dependency access. For an offline build, provision a clean upstream checkout at the exact tagged commit plus its Gradle distribution and dependencies. The build script checks the pinned Git tag and commit before invoking Gradle. Verify distribution provenance independently. Run sequentially with loopback ports 18600–18604 and 31600–31604 free. Keep runs/ private. It contains disposable validator secrets and node data. Never archive the whole directory. The ephemeral transaction signer dies with the process.

The short runs are smoke tests. Default runs wait for at least 10,000 blocks at two seconds per block before starting a new FULL sync observer. Each run has a fresh genesis. Compare nodes within one run. Do not compare state roots between distinct genesis networks. Review config.json, chain/genesis.json, manifest.json, args files, tx files, trace.jsonl, rejections.json (PQ only) and result.json. The final result is written only after comparisons pass. Latencies include polling and are not throughput benchmarks.

## Gate status through v3

| Gate | Implemented here | Evidence still needed |
| --- | --- | --- |
| G0 | Pinned source build script, stock deployment, sender probe, restart with three surviving validators, fresh observer and hash/root checks | Run on the actual build, validate full replay and collect baseline performance |
| G1 | External ML-DSA-65 signer, old wire fixtures, existing overlay compiled separately by javac, rejection tests, CREATE and CALL | v3 overlay now executes registry and key lifecycle against actual Besu world state offline; live pool/gossip/import, contract suite and 10,000-block replay remain unverified |
| G2 | Classical QBFT retained | Authenticated messages, historical proofs, quorum, membership and failure testing |
| G3 | Loopback lab only | Authenticated transport, recovery, repeatable packaging, benchmarks, application fixtures, independent review |
| G4 | Excluded from fresh-chain trial | Authorised historical migration only |

The command named g1 exercises the existing v2 wire experiment. It does not certify G1. The overlay uses a compiled public binding and domain outside the genesis state root. It accepts an empty access list only. It has a placeholder legacy signature in its Java object. The baseline and experimental runs use different senders. The CLI performs structural checks and proof verification. Besu remains responsible for nonce, fee, balance and other stateful rules.

## Development signer

Use a disposable encrypted PEM with an externally supplied passphrase of at least 16 characters on stdin. Do not put secrets on the command line. The following example signs offline with a generated test domain. Registration is required before submission. The lab runner generates its own unrelated binding in memory.

~~~sh
umask 077
mkdir -p runs
openssl rand -hex 32 > runs/demo.pass
node cli.js generate runs/demo.pem < runs/demo.pass > runs/pub.json
node cli.js address runs/demo.pem < runs/demo.pass
domain=0x$(openssl rand -hex 32)
node cli.js sign runs/demo.pem "$domain" tx.json < runs/demo.pass > runs/tx.raw
node cli.js verify runs/tx.raw "$domain" runs/pub.json
~~~

For a matching disposable lab only, use node cli.js submit http://127.0.0.1:18600 RAW_FILE and node cli.js receipt http://127.0.0.1:18600 TX_HASH. Never reuse the example passphrase file or keep it beside real key material. The client exposes no private signing RPC.

## Next protocol decision

Keep the public v2 vectors immutable. A new genesis or coordinated activation must define the versioned signing domain and type, explicit key version, authenticated network discriminator, address derivation and reserved address rules. Before writes, specify the registry state layout and root, proof format, snapshot and replay behaviour. Require proof of possession at bootstrap and both old-key approval and new-key possession on rotation. Revalidate queued transactions against the activated binding. Do not enable administrator recovery by default. No application, wallet, validator or transport security claim follows from a successful offline signature check.

## Local release fallback and offline conformance

The provisioned `toolchain/` contains a release distribution, a source archive, and a local macOS JDK 25. Neither archive's provenance was independently verified. These commands are **development evidence only**; the default `g0` and `g1` still demand the pinned clean Git checkout and source-built distribution.

~~~sh
cd client # if starting from the project root
export JAVA_HOME="$PWD/toolchain/jdk25/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
npm test
npm run offline:local
npm run g0:smoke
npm run g1:smoke
~~~

The offline runner compiles the exact v2 overlay with javac, verifies patch drift against the saved patch, and runs 20 fresh Node/OpenSSL-signed fixtures through Besu's patched Java decoder and Bouncy Castle verifier. It asserts canonical re-encoding and detached-copy preservation. It does not start validators or write validator secrets. This complements the old immutable Java-to-Node vectors. `npm run offline` uses the pinned source-build path instead.

Observed 28 December 2026: 23 Node tests and 20 offline conformance fixtures passed; stock and PQ live smoke attempts generated genesis but failed at loopback RPC with `EPERM` in the managed execution environment. These attempts do not establish any live chain result. Run the smoke commands from a normal local Terminal with loopback access. Full G0/G1 evidence still requires the pinned source build and 10,000-block replay.

## v3 key lifecycle proposal

`registry.js` is a deterministic offline model, separate from v2 and not called by the Java overlay. See `REGISTRY_V3.md` for the exact proposal, test coverage, and integration blockers. It does not establish G1 or implement persistent authenticated Ethereum state.

## Native v3 integration (28 December 2026)

`v3/PROTOCOL.md` documents the implemented fresh-chain native `0x72` protocol, authenticated registry slots, proof roles, gas and assumptions. `v3/patch.py` and `v3/besu.patch` are an independent overlay (do not apply it on top of v2). `v3/NativePQ.java` plus generated upstream patches implement the state check, native enroll/rotate and pool revalidation. `v3/cli.js` is an encrypted external signer for generate/bootstrap/genesis-alloc/sign/rotate/verify/submit. Both passphrases for rotate are supplied as a JSON array on stdin; no private key or passphrase enters RPC or command arguments. `verify` is stateless only; the node must check the authoritative state.

Use a normal local Terminal with Node 26 and installed dependencies:

~~~sh
cd /path/to/PQB-Post-Quantum-Blockchain/client
bash run-local.sh check
bash run-local.sh offline
bash run-local.sh smoke
# After the smoke passes, choose ONE full qualification path:
bash run-local.sh full-local # existing toolchain; development evidence
bash run-local.sh full-source # clean pinned source build; requires dependency access
~~~

The preflight binds only the ten loopback lab ports, checks a loopback connection, then closes them. `EPERM` or `EACCES` means the execution environment denies socket access, not a Besu or RPC configuration error. `EADDRINUSE` means an existing process occupies a port. No firewall setting is modified, no public interface is bound, and no process is forcibly killed by preflight.

Observed: 28 Node tests pass, 19 native v3 execution/decoder fixtures passed across two Forest replays and one Bonsai replay, with 18 identical state-root checkpoints. The managed environment denies even binding a plain Node loopback server, so all live four-validator and full-replay claims remain pending. See `runs/v3-offline-*/result.json` and `state-conformance.log`. The old v2 fixture suite remains intact.

Extended verification also passed for **10,000 offline serialized blocks** (100 periodic calls using the rotated key plus six lifecycle transactions), with matched transaction, receipt and state roots for every block, historical registry trie proof validation, stale-key block rejection and actual layered pool stale-entry eviction/new-version retention. Reproduce with `bash run-local.sh offline-full`. This uses synthetic London headers and no network or QBFT seals and therefore does not substitute for the requested live qualification.

## Node.js developer SDK

[SDK installation and usage](sdk/README.md) covers local wallet enrollment, rotation, native transfers, contract deployment, ABI calls and receipt recovery. Run `node sdk/pack.mjs` from client/ to package the current SDK. With the existing PQD devnet running, use `node sdk/pqd.mjs runs/v4-ZCH6ZW` for a read-only balance check.

## Future plans

### PQC-native browser wallet — deferred

Parked on 29 December 2026. No release date is set. The existing SDK browser provider remains available independently.

Proposed scope includes ML-DSA-65 wallet creation, encrypted backup and recovery, user-approved account enrollment, transaction review and signing, EIP-1193 app connections, ERC-20 token management, network switching and key rotation.
