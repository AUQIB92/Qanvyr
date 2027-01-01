# PQC Besu 0.2 | native transaction experiment

Private Linux lab for Besu 26.12.1, upstream fd5c6b04693880e79d4331ec2adc9e338b3d41fb. This replaces the 0.1 hybrid access-list experiment with a private typed envelope. The test profile accepts PQ transactions only. Keep it isolated from other chains. Existing smart contracts are outside this release.

## Reproduce

Set JAVA_HOME to Java 25. On Linux x86-64 use Bash, Python 3.10+, curl, tar and sha256sum. Run from a fresh writable extraction with local ports 18600–18603 and 31600–31603 free.

    python3 check.py
    bash run.sh

check.py checks the saved log and public vectors for consistency. run.sh downloads pinned archives from GitHub and Maven Central, checks SHA-256, compiles the overlay using Eclipse ECJ, generates fresh test keys and vectors, then runs four local QBFT processes. See results.log and chain.log for observed outputs. Fresh runs have different keys and hashes. The trial signer intentionally discards secret keys. The work directory contains disposable validator secrets, so never share it. Only public fixtures are bundled.

patch.py regenerates besu.patch from pinned sources. It modifies the transaction model, enum, codec maps, validator, processor and pool accounting. NativePQ.java contains the verifier and codec. The generated Registry.java supplies three public bindings and a fresh 32-byte domain. compile.sh places compiled classes ahead of release jars. This is a tested classpath overlay rather than a complete upstream Gradle distribution. To check saved vectors with the compiled code, replace generated work/Registry.java and work vector files with the vectors directory contents and repeat the second compilation and Trials check stage only. Do not apply the patch twice.

## Wire format and verification

0x71 is experimental and private. It has no allocation on public networks. Wire bytes are 0x71 followed by RLP([sender20, bodyBytes, signatureBytes]). bodyBytes is the RLP serialization of [chainId, nonce, priorityFee, maxFee, gasLimit, destinationOrEmpty, value, calldata, []]. The decoder checks the canonical re-encoding and bounds the wire payload to 150,000 bytes. Nonempty access lists remain unsupported. Registered scheme IDs 0,1,2 select ML-DSA-65, SLH-DSA-SHA2-128s or SLH-DSA-SHA2-128f. Each fixture account is the last 20 bytes of Keccak-256 of its public key SubjectPublicKeyInfo encoding.

The signed message concatenates ASCII BesuLab/PQ/v2, network domain, byte 0x71, one-byte scheme ID, sender and bodyBytes. The signature is verified with the registered public key via Bouncy Castle 1.86 bundled with Besu. No ECDSA proof is on the wire. Besu's legacy Java object still contains a placeholder SECP field for structural compatibility. It never authorises this type. Do not rely on legacy RPC signature fields or public-key recovery. A production client must represent signature variants explicitly.

## Observations from a single host

Scheme | Proof bytes | Wire bytes | Sign p50 ms | Verify p50 ms | Gas
---|---:|---:|---:|---:|---:
ML-DSA-65 | 3309 | 3378 | 3.165 | 0.392 | 59236
SLH-DSA-SHA2-128s | 7856 | 7925 | 818.149 | 1.180 | 77424
SLH-DSA-SHA2-128f | 17088 | 17157 | 39.332 | 2.378 | 114352

Java timings use 2 warm-up signatures then 11 samples and 20 warm-up checks then 101 samples per scheme on a repeated message. Sign timing excludes key generation and signer initialisation. Verify timing includes message construction with cached decoded public keys. These are indicative microbenchmarks, not throughput or comparable security-level measurements. SLH-DSA 128 variants and ML-DSA-65 target different security categories.

For each scheme the lab transferred 125 wei on four local validators, checked receipt agreement and balances, rejected three invalid variants at all four nodes and rejected replay at the submitting node. The pool accounts for proof bytes. Private gas policy adds 25,000 + 4 × signature bytes to the 21,000 transfer charge. The 73.2% lower ML-DSA gas than v0.1 reflects this experimental schedule and removal of access-list charges, not a measured CPU speedup. Prior baseline and hybrid logs are included for comparison. The old signed transfer was 3,571 bytes excluding the outer three-byte RLP wrapper. The new ML-DSA wire size falls by 193 bytes, about 5.4%. Security mode changed from hybrid to PQ-only.

## Design decisions and limits

Use ML-DSA-65 for routine test traffic. For a hash-based profile, 128s saves bandwidth and verifier work when signing latency can be tolerated. Select 128f for faster signing when larger messages are acceptable. Stateful XMSS/LMS require carefully managed signing state including crash and backup recovery. They were excluded from this first stateless comparison.

QBFT and peer authentication remain classical. The account registry is compiled and lacks authenticated state, rotation and recovery. No interoperability claim for public Ethereum, production wallets, other fork profiles, your existing applications or historical chains. No full sync, malicious block import, live migration, independent vector validation or sustained throughput qualification yet. Before trials with real assets, address these gaps, calibrate gas and obtain independent review.

Primary references
- https://csrc.nist.gov/pubs/fips/205/final
- https://csrc.nist.gov/pubs/fips/204/final
- https://csrc.nist.gov/pubs/sp/800/208/final
- https://eips.ethereum.org/EIPS/eip-2718
- https://github.com/besu-eth/besu/releases/tag/26.12.1


Research protocol, agent-neutral workload schema and publication gates are in research/RESEARCH_PLAN.md. It defines comparison controls and the evidence needed before making performance or security claims.
