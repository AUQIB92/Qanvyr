# PQC-BESU isolated deployment candidate

Status on 28 December 2026 — compiled only. For a fresh permissioned pilot with synthetic assets. The live v4-ZCH6ZW demo has its own keys, chain history, validator set and immutable token issuer. Never copy that directory to a new operator. This profile has a different genesis and cannot join the demo.

## Build and approve

Run from client/ with Node 26, JDK 25 on PATH, JAVA_HOME set and dependencies installed from the lock files. Use five independent hosts and dedicated service accounts. Protect the reviewed source, runtime, distribution and release directory from service account writes. Keep all setup inputs under change control.

- On a connected build host run `bash build.sh` and `node v4/profile.js --source`. The latter requires the pinned clean upstream checkout. Archive pq-besu.jar and release.json together with the matching Besu distribution and reviewed launcher. Have another operator confirm the upstream commit and dependency provenance. Record the SHA-256 of release.json in a separate approved deployment configuration. A hash taken solely from the received package cannot establish authenticity.
- `bash run-local.sh pq-build` uses the bundled archive. The resulting local manifest is development evidence. The launcher checks hashes against the supplied approval pin. It cannot establish who approved them.
- Compile the issuer with `node release/compile.mjs`. The token dependencies come from the sibling pqc-besu-0.3/token package. ControlledIssuer.json includes the input sources, compiler settings, ABI, creation code and its hash.

The core release excludes privacy operations. For a separate experimental build using an optional confidential state channel, follow [privacy/README.md](../privacy/README.md) before assembling genesis. The private units application is separate from the public ERC-20 controller.

## Form a network

1. Generate a fresh transaction discriminator once with `node release/network.mjs domain`. Set NETWORK to the same output on all hosts. Never reuse this value for another deployment, including a fork with copied account state.
2. Each operator selects a unique private IPv4 address on a restricted network. Indices 0–3 are validators and 4 is the observer. Allow only those hosts on TCP 30303. On each host run `node release/network.mjs identity "$NETWORK" "$INDEX" "$IP" "$SECRETS" member.json`. SECRETS must be a new directory on protected storage outside the network directory. This generates raw file keys and a TLS password in the directory. Protect the entire directory as a signing credential. Only member.json goes to the coordinator. Authenticate each operator and compare public fingerprints over an independent channel.
3. Generate the three officers' transaction keys separately with `node v3/cli.js generate officer.pem` and `node v3/cli.js bootstrap officer.pem "$NETWORK"`. Both commands require the password on stdin from a secret manager. Build accounts.json as an array of the public bootstrap results, adding a decimal string wei allocation to each. Include the deployer and approved transacting accounts. Record the approved balances separately. Validate account control and officer independence off chain.
4. Run `node release/network.mjs assemble "$NETWORK" public accounts.json member0.json member1.json member2.json member3.json member4.json`. The assembler verifies PQ possession and genesis entries. Distribute public/ to each host. Independently review the roster, domain, allocations and genesis before distributing PQ_GENESIS_SHA256 and PQ_RELEASE_SHA256 through trusted configuration. The genesis pin binds the TLS pins and IPs through the roster hash.
5. Use a private writable parent directory for each node with the public files under it. Set ROOT to this directory, BUILD to the release directory and DIST to the matching distribution. Run once per operator with `node release/node.mjs initialize "$INDEX" "$ROOT" "$SECRETS" "$BUILD" "$DIST"`. Preserve the binding marker and votes together. Mount the credentials read-only after initialization.
6. Start under the service manager with `node release/node.mjs start "$INDEX" "$ROOT" "$SECRETS" "$BUILD" "$DIST"`. Only the observer exposes loopback HTTP RPC on port 8545. Keep access restricted to a trusted local application. Discovery is off. Monitor authentication and matching RLPx log entries, quorum, finalized heights, peer loss, disk usage, signing failures and certificate expiry. The required TLS group is a configuration constraint. Independent session capture is still needed for qualification.

## Issue and manage tokens

Use `node release/prepare.mjs request.json > unsigned.json`. Each request contains sender, version and nonce as strings and a method. Use lowercase addresses. Sign the output via `node v3/cli.js sign officer.pem "$NETWORK" unsigned.json > signed.raw` with the officer password on stdin. Submit from the observer host with `node v3/cli.js submit http://127.0.0.1:8545 signed.raw`. Check the receipt and event before proceeding. Handle signed bytes as authorizations until consumed.

| Method | Additional request fields |
| --- | --- |
| deploy | officers (three distinct registered addresses), name, symbol, documentHash (32-byte commitment to the approved asset document), cap (decimal string) |
| propose | controller, action, target, value and expires (Unix seconds within 24 hours) |
| approve | Same reviewed fields as propose plus id, maker and epoch from Proposed. A different officer signs. |
| pause | controller |
| cancel | controller and id |

Use decimal strings for numeric fields. The deployment receipt identifies the controller. Read token() on it for the ERC-20 address. Start paused. Propose eligibility for each holder with value 1, approve it, then repeat for the next holder. Value 0 revokes eligibility. Resume uses action resume and value 0. Issue uses action issue, the eligible target and whole units. ReplaceOfficer uses action replaceOfficer, the new target and slot 0, 1 or 2. Eligibility changes, pauses, resumes and officer replacements invalidate older proposals. Read each proposed action independently before approving. The lifetime issuance cap does not replenish on redemption. The inherited redeem call burns units and emits an event. It does not settle cash or prove delivery of an asset.

## Incident and release gates

On suspected signing compromise isolate the affected host and preserve the journal. Never start a cloned validator or restore a stale vote record. A single officer can pause token movements. Two other officers can replace one officer. Loss of two officers can strand governance. A missing validator key, replacement certificate or endpoint change requires a coordinated migration in this profile. There is no online validator rotation. Plan well before the 365-day certificate expiry. Do not reuse old network domains after migration.

Before real issuance, obtain independent review of the protocol changes, contracts and key custody. Demonstrate cross-host consensus, actual TLS group and authentication, signed transaction replay rejection, crash recovery with prepared certificates, protection against signing-state rollback, full historical sync, operational monitoring, key replacement and disaster recovery. Measure sustained and peak load. Reconcile all issuance, redemption and custody events against an authoritative asset register. Establish legal rights, issuance permissions, investor checks, settlement, disputes and recovery procedures for the chosen asset and jurisdiction. The software cannot certify these external controls.
