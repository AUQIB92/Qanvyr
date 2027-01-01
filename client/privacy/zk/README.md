# Proof-only state channels

The Rust verifier and host-side transfer logic compile. Guest proof generation and end-to-end validation are pending. Use a fresh isolated development chain with dummy balances. No production security or post-quantum security level has been established.

## What a validator checks

Type 0x72 operation 4 (zkState) is a zero-value transaction to the existing registry. A registered ML-DSA relay signs the envelope and pays gas. Genesis pins the channel's initial state and a reviewed RISC Zero guest image. No operator keys are installed. Operation 3 rejects channels with an image. Operation 4 requires empty operator slots and a nonzero image.

The payload begins with channel, old root, new root, receipt commitment (32 bytes each), then the next sequence (8 bytes big endian). The remaining bytes encode a Borsh SuccinctReceipt<ReceiptClaim> for RISC Zero 3.2.0 with a pruned claim, Poseidon2 and an eight-level control inclusion path. Variable-length fields are checked before decoding. Earlier proofs carrying open claims must be regenerated. The verifier reconstructs the journal from the 32-byte network discriminator followed by the 136-byte header. It checks successful execution against the genesis image. No dev, Groth16 or composite receipt path is provided. Only the stateful validator runs the proof verifier. Offline envelope verification checks the relay signature and format only.

The sample guest models 16 fixed accounts. Each leaf commits to the network, channel, index, owner hash, unsigned 64-bit balance and random salt. The root hashes the domain, sequence and ordered commitments. A transfer opens two distinct leaves, checks the sender's 32-byte secret, conserves units with checked arithmetic and refreshes both salts. A successful transition consumes the previous root and sequence. Concurrent spends on the same head require re-proving after the first succeeds. No mint, redemption, ETH bridge, ERC-20 integration or RWA policy is included. The guest is application code. A different application requires a reviewed image and its own channel.

## Build a candidate

Run from client using Node 26, the installed client dependencies and Cargo. The validator and full builds also require JDK 25. Both Cargo.lock files must be present. Builds reject dev mode and skipped guest or kernel compilation.

| Command | Purpose |
| --- | --- |
| `bash privacy/zk/build.sh check` | Host-side transfer tests, verifier build and tests, JavaScript tests and signed malformed transactions through Besu. Creates no proof or release. |
| `bash privacy/zk/build.sh full` | Complete candidate on a host with the RISC Zero Rust guest toolchain and native proving dependencies. On macOS this includes Apple's Metal compiler. |
| `bash privacy/zk/build.sh proof` | Generate the public test proof on a compatible prover host without Besu. Save proof.bin, its SHA-256 and the guest image ID. |
| `bash privacy/zk/build.sh fixture` | Build the local validator and verify the supplied test proof, then run Besu replay and package a candidate. Requires the three values below. |

For a separate prover host, generate the proof from the same reviewed source and lockfiles. Transfer only the public synthetic proof to the validator. Set PQ_ZK_FIXTURE to its absolute path, PQ_ZK_FIXTURE_SHA256 to the separately approved lowercase SHA-256 digest without a prefix, and PQ_ZK_IMAGE to the independently approved guest image with a 0x prefix. Never send a live wallet witness to a build host. An external test fixture does not provide a wallet prover. A compatible local prover is still required to spend.

Locally computed digests identify the candidate. Obtain independent approval of binaries, sources, toolchain, guest image, genesis and manifest before deployment.

The build runs the JavaScript tests and calls `bash run-local.sh pq-zk-build`. That command requires PQ_ZK_VERIFIER, PQ_ZK_SHA256 and PQ_ZK_FIXTURE. It checks the fixture and runs a re-signed altered journal, successful payment and stale replay through the packaged Java transaction processor. A successful build includes pq-receipt and proof.bin in the release directory and pins both hashes and the guest image in release.json. Each release node repeats the proof checks before starting. The ordinary pq-build manifest cannot launch this profile. The local build uses the bundled Besu archive. For pinned upstream builds use `node v4/profile.js --source --zk` with the same environment and a verified clean checkout.

One approved guest image per release may serve multiple channels. Use fresh genesis. The profile marker now holds the image ID. The provisional gas surcharge is 6 million per proof, with normal calldata and metadata costs added. The client requests 24 million gas. Old phase-one genesis, verifier protocol, unencrypted snapshots and Disclosure/1 files are incompatible. Preserve any previous files separately. No migration runs automatically.

## Operator and holder setup

Use the release setup in ../../release/README.md. File arguments below are examples. Keep private inputs in protected storage outside the repository. The shell commands for the wallet use the prefix `node privacy/zk/transfer.mjs`.

1. Independently approve the network discriminator and a fresh channel ID. Both are nonzero 32-byte lowercase hex strings with a 0x prefix. Verify the guest image against an independent build. On the holder host set PQ_ZK_PROVER to its canonical absolute binary path and PQ_ZK_PROVER_SHA256 to its approved lowercase SHA-256 digest without a prefix. Set PQ_ZK_ELF and PQ_ZK_ELF_SHA256 to the canonical guest ELF path and approved file hash. The image command prints its image ID.
2. Generate an ML-KEM viewing key per holder and one for the coordinator via `node release/private-units.mjs key view.pem`. Generate a separate ML-DSA instruction key per holder via `node v3/cli.js generate sign.pem`. Supply strong passphrases on stdin. Preserve encrypted backups. Set PQ_ZK_VIEW to your own verified public viewing SPKI and run `owner NETWORK CHANNEL secret.box` on the holder host. Retain secret.box privately and send only its printed owner hash and both public SPKIs to the coordinator.
3. Prepare a private directory JSON file with network, id, image, coordinator (viewing SPKI), and members, an ordered array of 16 objects containing owner, sign and view. Verify the mapping independently. Set PQ_ZK_DIRECTORY to its canonical absolute path and PQ_ZK_DIRECTORY_SHA256 to the approved digest of the exact file. Keep this directory off chain. Use PQ_ZK_RPC for a trusted loopback HTTP endpoint, for example http://127.0.0.1:8545. PQ_ZK_KEY names the current role's encrypted PEM, mode 0600. Commands using that key read the passphrase on stdin.
4. On the coordinator host run `init balances.json state.box channels.json` with a private array of 16 decimal strings in directory order. Check the allocations before approval. Append channels.json after the five member files in the release network assembly command. Only channels.json goes into the genesis workflow. Keep all snapshots and recovery keys under separate access controls.

## Transfer and recovery

1. Run `head` and use its root for previous. Prepare a confidential instruction JSON object with integer indices from and to, decimal strings amount, version and nonce, the recipient's approved owner hash in recipient, the previous root in previous and the registered gas relay address in sender. Use string "0" for a zero nonce. Verify identity and amount before signing.
2. With the sender instruction key run `authorize intent.json signed.json`. With the recipient instruction key run `consent signed.json agreed.json`. Transport these plaintext instructions privately. Both signatures authorize opening the two balance records in the coordinator workflow. The guest enforces spending authority through the sender secret. It does not enforce this off-chain disclosure policy.
3. With the coordinator viewing key run `scope state.box agreed.json scoped.box`. The holder uses their viewing key to run `prove scoped.box secret.box agreed.json candidate.box request.json receipts.json`. Transfer the encrypted candidate to the coordinator and retain a durable copy before relaying. The two encrypted receipt openings are ordered sender then recipient. Protect the mapping to real identities separately.
4. Supply only request.json to the relay. Run `node v3/cli.js --privacy sign relay.pem "$NETWORK" request.json > signed.raw` with its password on stdin. Submit with `node v3/cli.js --privacy submit "$PQ_ZK_RPC" signed.raw`. Keep the raw transaction. Serialize updates until the coordinator confirms each one.
5. With the coordinator viewing key run `merge state.box candidate.box signed.raw updated.box`. This requires a valid signed envelope, successful canonical inclusion, matching registry network, guest, sequence, receipt and roots, and the same current head commitment. On failure preserve the old snapshot and candidate. Recheck the trusted node and recover missed transitions in order before further spending. A commitment cannot recover a lost opening.

## Recover a missed sequence

The coordinator retains the last confirmed encrypted snapshot, the ordered encrypted candidates and their signed transactions. Use `recover state.box updates.json recovered.box` with the coordinator viewing key and trusted RPC. The locally maintained updates.json contains an array of entries such as `[{"partial":"candidate1.box","raw":"tx1.raw"},{"partial":"candidate2.box","raw":"tx2.raw"}]`. Paths are relative to the working directory. Only use a trusted local file manifest.

Recovery requires one to 64 consecutive candidates through the current head. Each update is checked against the previous snapshot, the signed header, a successful receipt and canonical transaction order. Intermediate transitions in the same block share an end-of-block state check. The final commitment must match the current registry. The wallet writes and syncs the new encrypted file before publishing it via a non-overwriting hard link. Use a local filesystem supporting hard links and directory sync. Never delete the last confirmed snapshot on failure. For a longer gap restore a newer checkpoint. Loss of all copies of an opening is unrecoverable.

## Deployment blockers

The coordinator sees all balances and can disclose or withhold them. The sender's prover learns both affected balances. Relay, timing, fees, commitments, sequence and channel remain visible. The protocol lacks guest-level recovery and key rotation. KEM envelopes protect confidentiality. Verify origin through authenticated delivery and independently checked commitments.

Require a real proof build, five-node agreement, restart, replay, recovery and sustained-load exercises, independent review of the proof security parameters, consensus behavior and key management before considering real assets. The verifier is still a serialized subprocess with a timeout. Operational failure can interrupt validation. The positive verification cache holds 256 digests and never bypasses the current root and sequence checks. Measure proof sizes against RPC, pool and 1 MiB payload limits. Calibrate resource controls and gas on the target hardware. No production or quantum security level is certified.
