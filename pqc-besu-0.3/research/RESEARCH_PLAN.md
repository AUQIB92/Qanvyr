# Research protocol: PQ signatures in native EVM transactions

**Project:** independent PQC Besu research  
**Artifact:** native typed envelope prototype, type 0x71  
**Upstream under test:** Besu 26.12.1  
**Status:** prototype results, not a publication claim

## Research question

Can an EVM client add post-quantum signatures to native transactions while keeping existing contract bytecode and sender addresses usable, with measurable costs in wire size, verification, transaction processing and consensus throughput?

## Hypotheses

1. A native typed envelope can carry a post-quantum signature and preserve EVM execution semantics for successful calls.
2. Stateless hash-based options show a distinct bandwidth, signing and verification trade-off against ML-DSA.
3. Validation cost should be charged by a deterministic schedule tied to a reproducible resource model. Signature length alone does not establish a fair gas schedule.
4. Pool, block import and historical replay produce identical validity decisions.
5. These hypotheses do not establish PQC security for QBFT validators, peer authentication or applications that independently verify ECDSA.

## Agent-neutral workload format

Any autonomous agent, human client, wallet or script can produce JSON-lines records. The harness uses no vendor-specific API or prompt format.

```json
{"case_id":"stable-id","algorithm":"ML-DSA-65","network_id":"domain-hex","key_ref":"opaque-test-key-id","nonce":0,"to":"0x...","value_wei":"125","data":"0x","max_fee_wei":"2000000000","priority_fee_wei":"1","gas_limit":400000,"expected":"accept"}
```

Adapters return case ID, encoded length, acceptance, RPC error class, transaction hash, receipt block hash, gas, latency, and tool/version metadata. A signer is abstracted as sign(message, key_ref, profile). Adapters identify whether signing time includes network or queue latency. Agent output never defines success.

Required workload families include valid transfers and contract calls, wrong-domain replay, modified fields, malformed encodings, duplicate submissions, invalid or unknown keys, and identical checks across pool admission, block import, restart and replay. Unsupported cases must be labelled `not_implemented`, never `pass`. The current static registry has no rotation or revocation tests.

## Threat model

An adversary can submit arbitrary bytes, alter signed transactions, replay across chains, flood RPC or peer inputs, send inconsistent transactions to validators, restart nodes and choose expensive supported schemes. The prototype does not defend against a malicious validator supermajority, compromised signer or build host, implementation side channels, quantum attacks against unmodified QBFT signatures, or classical peer impersonation. It does not hide transaction contents.

## Experimental controls

Use the same Besu tag, JVM, provider, hardware, validator count, genesis state, call data and semantic transaction fields. Vary only the signature scheme or declared protocol mode. Final measurements need at least 30 signing samples and 1,000 verification samples per scheme. Report p50, p95, p99, median absolute deviation and raw samples. Exclude key generation from signing time unless separately reported. Record CPU model, RAM, OS, JDK, JVM flags, provider and commit.

Throughput claims require at least four validators on distinct hosts, measured RTT and loss, and five repeated runs per configuration. The existing four-process loopback test proves integration only. Report sustainable TPS at fixed p95 latency and queue depth, not peak TPS. Disclose failed and dropped runs.

## Required measurements

Report public key and signature sizes, wire bytes, encoding and decoding time, signing and verification latency, validation CPU, memory, pool bytes, block bytes, gas, committed TPS, p50/p95/p99 finality, replay throughput and failure rate. Separate cryptographic time from JVM startup, RPC, block period and agent orchestration overhead.

The current gas formula, 25,000 plus four gas per signature byte, is a prototype policy. It is not calibrated. A release proposal must measure CPU and memory bounds under adversarial load, then choose conservative deterministic metering.

## Validity and compatibility evidence

Compare stock Besu and the modified client from equivalent state using the application owner’s contract corpus. Include transfer, creation, proxy, access control, revert, logs, nested calls and sender observation. Compare state roots, receipt, logs, sender, status and storage. Current fixtures only prove transfers and envelope round trips.

Prove identical authorisation at RPC admission, pool gossip, block building, import, sync and replay. Inject invalid blocks directly. Verify canonical encoding and transaction hash with an independent implementation. Ensure RPC does not portray a placeholder legacy signature as genuine.

## Publication gate

Do not claim a breakthrough until the protocol is specified, an independent implementation consumes the vectors, all validation paths are covered and independent review finds no unresolved critical issue. Publish costs and negative findings. State that consensus and transport remain classical until separately changed.

Suggested paper sections: motivation and threat model; envelope and address compatibility; security properties; client integration; reproducible experiments; comparison with reported QoreChain, Minerva and Polygon approaches; limitations and migration; artifact reproduction.

## Current decision

Use ML-DSA-65 for integration tests and retain SLH-DSA-128s and 128f as comparisons. Do not choose a production hash-based profile from a single-host Java microbenchmark. Build an authenticated registry and explicit transaction representation before optimizing cryptographic kernels. Evaluate validator consensus in a separate branch.
