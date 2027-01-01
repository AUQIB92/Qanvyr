# Isolate QBFT commit seal verification and test distinct commit digests

## PR description

QBFT checks two digests during commit validation. The proposal digest must match the payload, and the seal must authenticate the message sender against the expected commit digest. The existing happy-path test uses the same value for both, so a substitution can go unnoticed.

This patch adds a regression test with distinct digests and extracts the existing recovery and author comparison into a default verifier. A package-private constructor allows tests to exercise verifier rejection and validation order. The public constructor, logs, chain configuration, wire encoding, quorum rules and default signature behavior stay unchanged.

The motivation is a future explicit-key validator profile. This change remains scoped to the current SECPSignature payload. It introduces no new algorithm or public extension point.

## Fixed issues

Design discussion pending. No production defect claimed.

## Local evidence

- Applied cleanly to the available 26.12.1 source snapshot and compiled the modified class with JDK 25.
- Compared 64 ECDSA commit cases against the shipped validator. Both accepted the single valid case and rejected the other 63.
- Exercised verifier argument binding, rejection, and early returns for membership, round and proposal digest.
- Pending before submission are rebasing on current main, Gradle unit tests, Spotless, the repository checks and contributor sign-off.
