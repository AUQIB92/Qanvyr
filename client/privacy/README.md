# Native confidential state channels

This experimental profile is for a new chain. An existing public transfer, token balance, event or contract call stays visible. A channel does not move ETH or convert a public ERC-20 balance. The private units example starts a separate, fixed-supply ledger. Do not represent the same assets on both ledgers without a reconciliation and locking mechanism.

For the separate experimental proof-only path see [ZK channel setup](zk/README.md). The operator model below applies to operation 3 only.

## Who learns what

| Party | Information |
| --- | --- |
| Validators, observer and RPC readers | Payer address, public keys and signatures, channel ID, sequence, old and new state commitments, receipt commitment, fees and timing |
| Both operators | Full application state and instructions, including holders, eligibility, amounts and balances |
| Sender and recipient | A receipt for their transfer when delivered by an operator |
| Auditor, issuer, custodian or regulator | Each receipt explicitly encrypted to their verified viewing key. A full-ledger operator sees all state. |

A dedicated relay pays gas. Reusing the holder's address as relay reveals that association. Timing, key reuse, endpoint traffic and file sizes can also disclose relationships. The setup coordinator sees genesis allocations. Keep personal information out of public files.

## Consensus boundary

Type 0x72 operation 3 carries zero wei to the protocol registry at 0x000000000000000000000000000000000000f071. Its 10,702-byte payload starts with four 32-byte fields (channel ID, prior root, next root, receipt commitment) and an eight-byte big-endian sequence. Two ordered pairs of canonical 1,974-byte public keys and 3,309-byte ML-DSA-65 signatures follow. Each operator signs the ASCII string PQC-BESU/PrivateState/1 followed by the network discriminator and 136-byte header. The relay signs the outer transaction.

The native processor checks both signatures, the genesis key commitments, current root, next sequence and relay authorization. It atomically stores the next root, receipt commitment and sequence in the registry on success. There is no RWA-specific consensus rule. Ordinary EVM code cannot directly execute private application logic. A pair of dishonest operators can authorize a false state. Either can halt updates by withholding approval. This is trusted confidential computation with two approvals. No zero-knowledge validity proof is provided.

The sample application hashes the exact serialized, salted state and signed receipt using Keccak-256. Keep JSON field order intact. Each delivered copy uses an independent ML-KEM-768 encapsulation, HKDF-SHA384 and AES-256-GCM. Use authenticated delivery and verify fingerprints independently. Disclosure grants the whole selected receipt. Recipients can copy it and access cannot be revoked retroactively. The chain stores commitments only. Back up both encrypted snapshots and their keys independently.

## Provisioning

From client/ use Node 26, JDK 25 and the matching Besu build. Follow release/README.md for the five-host setup. Keep new files in a private directory outside source control. Use restrictive permissions including `umask 077`. Feed passwords of at least 16 characters on stdin from a secret manager.

1. Generate independent signing keys for both operators and each holder using `node v3/cli.js generate file.pem`. Use each returned spki. Generate independent viewing keys via `node release/private-units.mjs key view.pem`. This prints the public viewing key in hex. The relay must have a separate funded native account. Keep operator approval keys separate from validators and funded accounts.
2. Create private input.json with network (the fresh NETWORK discriminator), keys (two approval SPKIs), operators (their two viewing SPKIs in matching order), supply (decimal string) and holders (array of objects with sign, view, balance as a decimal string, and eligible as a boolean). Balances must sum to supply. Holder IDs are Keccak-256 of the signing SPKI bytes. Generate a holder ID with `node --input-type=module -e 'import {keccak256} from "ethers"; console.log(keccak256(process.argv[1]))' "$SPKI"`.
3. Run `node release/private-units.mjs init input.json state0.json channels.json`. Protect input.json as plaintext. Distribute encrypted state0.json to both operators. Share only channels.json with the genesis coordinator. Append channels.json after member4.json in the release/network.mjs assemble command. All five nodes must run the updated overlay. Approve the new genesis pin independently.
4. Use a trusted local RPC endpoint on the observer. Obtain the current public commitment with `node release/private-units.mjs head channels.json http://127.0.0.1:8545 > head.json`. Each reviewer should obtain their own trusted copy. The example CLI operates on the first channel in the file.

## Transfer and disclosure

Use the following sequence from client/. The examples assume the working files are in a protected directory accessible using the indicated paths. Each participant runs their own steps. Exchange only encrypted files and public approvals.

1. The holder prepares instruction.json containing previous (root from head.json), seq (next decimal sequence as a string), to (recipient holder ID), units (positive decimal string), operators (two verified viewing SPKIs). Run `node release/private-units.mjs instruct channels.json holder.pem instruction.json intent.json` with the holder password on stdin. Send intent.json to both operators.
2. Each operator runs `node release/private-units.mjs review channels.json view.pem approval.pem state0.json intent.json head.json first` with a JSON array of viewing and signing passwords on stdin. The second operator uses prefix second. Each obtains a candidate .state, .receipt and .approval. The application checks the signature, eligibility, available balance and conservation. Retain candidates until finality. Exchange only .approval files with the relay.
3. The relay prepares payer.json with sender, nonce and version as strings. Run `node release/private-units.mjs request channels.json first.approval second.approval payer.json request.json`, then `node v3/cli.js --privacy sign relay.pem "$NETWORK" request.json > signed.raw` with the relay password on stdin. Use `node v3/cli.js --privacy submit http://127.0.0.1:8545 signed.raw`. Confirm the successful receipt and exact transaction hash.
4. Run `node release/private-units.mjs head channels.json http://127.0.0.1:8545 "$BLOCK_HEX" > confirmed.json` at the receipt block. Run `node release/private-units.mjs finalize channels.json view.pem first.state first.receipt signed.raw http://127.0.0.1:8545 state1.json` with the viewing password on stdin. This writes a new encrypted snapshot after matching the signed transaction, successful receipt, block and current root. Keep state0.json for recovery. If multiple updates share a block, end-of-block storage shows the last update only. Retain the individual signed transaction and receipt for earlier updates. The CLI requires the matching record in storage. Serialize updates one per block for this pilot.
5. Deliver first.receipt privately to the parties. Each runs `node release/private-units.mjs open channels.json view.pem first.receipt confirmed.json` with their viewing password on stdin. Read output only in a private terminal. To disclose a single receipt run `node release/private-units.mjs disclose channels.json view.pem first.receipt confirmed.json "$AUDITOR_VIEW_SPKI" audit.json`. The auditor uses open with audit.json and independently fetched block data. No other ledger snapshot is required.

Before use with assets, qualify live admission, block replay, recovery, operator and viewing-key replacement, independent access controls and reconciliation. Key replacement, dynamic holder enrollment, public token bridging, proof of off-chain backing and confidential arbitrary Solidity execution are outside this implementation.
