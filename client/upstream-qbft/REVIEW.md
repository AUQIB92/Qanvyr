# Submission checklist

The source tree used for comparison is a local 26.12.1 snapshot without Git ancestry. The patch contains only two QBFT files. Keep local tools, test logs, validator data and application files out of the PR.

## Discussion

Suggested opening for the Besu community or an enhancement issue

> Would the team be open to isolating commit seal verification in QBFT as a first step toward explicit-key validator authentication? I have a small patch that keeps existing ECDSA behavior, tests distinct proposal and commit digests and exposes no public API. I would appreciate feedback on the scope before proposing wider changes to shared BFT codecs or historical verification. The motivating use case is an experimental permissioned ML-DSA network.

Use the [feature proposal template](https://github.com/besu-eth/besu/wiki/Design-Documents-Feature-Proposal-Template) and [contribution guide](https://github.com/besu-eth/besu/blob/main/CONTRIBUTING.md). Search existing issues and link the discussion to the PR.

## Local reproduction

Run bash verify.sh from this directory with the adjacent toolchain present. It compiles a test fixture from the snapshot and applies the patch in a disposable directory. The probe uses public test scalars only. It does not exercise ML-DSA or send network traffic.

## Check against a clean upstream clone

Run the following from this directory with network access and the matching JDK. Stop if the patch fails to apply or tests fail.

~~~bash
set -e
patch="$PWD/qbft-seal.patch"
work=$(mktemp -d)
git clone --depth 1 https://github.com/besu-eth/besu.git "$work/besu"
cd "$work/besu"
git switch -c refactor/qbft-commit-seal-verifier
git apply --check "$patch"
git apply "$patch"
./gradlew :consensus:qbft-core:spotlessCheck :consensus:qbft-core:test
git diff --check
git diff --stat
~~~

Read DCO.md and review the changes before signing off personally. Use the verified contributor identity and a personal fork. No commit, DCO attestation, issue or PR has been published by this package.
