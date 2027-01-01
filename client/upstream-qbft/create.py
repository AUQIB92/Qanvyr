from pathlib import Path
import tempfile, subprocess as sp
root=Path(__file__).resolve().parent
source=root.parent/'toolchain/source'
def path(folder, name):
    return Path('consensus/qbft-core/src')/folder/'java/org/hyperledger/besu/consensus/qbft/core/validation'/name
main=path('main','CommitValidator.java')
test=path('test','CommitValidatorTest.java')
with tempfile.TemporaryDirectory() as tmp:
    def git(*args):
        return sp.check_output(['git',*args],cwd=tmp)
    git('init','-q')
    for file in (main,test):
        dst=Path(tmp)/file
        dst.parent.mkdir(parents=True,exist_ok=True)
        dst.write_bytes((source/file).read_bytes())
    git('add','.')
    f=Path(tmp)/main
    s=f.read_text()
    s=s.replace('  private final Collection<Address> validators;', '''  @FunctionalInterface
  interface CommitSealVerifier {
    boolean verify(Address author, CommitPayload payload, Hash commitDigest);
  }

  private final CommitSealVerifier sealVerifier;
  private final Collection<Address> validators;''')
    s=s.replace('    this.validators = validators;', '''    this(validators, targetRound, expectedDigest, expectedCommitDigest, CommitValidator::verifySeal);
  }

  CommitValidator(
      final Collection<Address> validators,
      final ConsensusRoundIdentifier targetRound,
      final Hash expectedDigest,
      final Hash expectedCommitDigest,
      final CommitSealVerifier sealVerifier) {
    this.sealVerifier = sealVerifier;
    this.validators = validators;''')
    i=s.index('    final Address commitSealCreator')
    s=s[:i]+'''    return sealVerifier.verify(signedPayload.getAuthor(), payload, expectedCommitDigest);
  }

  private static boolean verifySeal(
      final Address author, final CommitPayload payload, final Hash commitDigest) {
'''+s[i:].replace('signedPayload.getAuthor()', 'author').replace('expectedCommitDigest','commitDigest')
    f.write_text(s)
    f=Path(tmp)/test
    s=f.read_text().rstrip()[:-1]+'''
  @Test
  public void verifiesSealAgainstCommitDigestWhenItDiffersFromProposalDigest() {
    final Hash commitDigest = Hash.fromHexStringLenient("0x2");
    final CommitValidator distinctDigests =
        new CommitValidator(validators.getNodeAddresses(), round, expectedHash, commitDigest);
    final SECPSignature seal =
        validators.getNode(0).getNodeKey().sign(Bytes32.wrap(commitDigest.getBytes()));
    final Commit msg = validators.getMessageFactory(0).createCommit(round, expectedHash, seal);

    assertThat(distinctDigests.validate(msg)).isTrue();
    assertThat(validator.validate(msg)).isFalse();
  }

  @Test
  public void rejectsCommitWhenSealVerifierRejectsTheAuthenticatedAuthor() {
    final SECPSignature seal =
        validators.getNode(0).getNodeKey().sign(Bytes32.wrap(expectedCommitHash.getBytes()));
    final Commit msg = validators.getMessageFactory(0).createCommit(round, expectedHash, seal);
    final CommitValidator rejecting =
        new CommitValidator(
            validators.getNodeAddresses(),
            round,
            expectedHash,
            expectedCommitHash,
            (author, payload, digest) -> {
              assertThat(author).isEqualTo(msg.getSignedPayload().getAuthor());
              assertThat(payload).isSameAs(msg.getSignedPayload().getPayload());
              assertThat(digest).isEqualTo(expectedCommitHash);
              return false;
            });

    assertThat(validator.validate(msg)).isTrue();
    assertThat(rejecting.validate(msg)).isFalse();
  }

  @Test
  public void checksRoundAndDigestBeforeVerifyingSeal() {
    final SECPSignature seal =
        validators.getNode(0).getNodeKey().sign(Bytes32.wrap(expectedCommitHash.getBytes()));
    final CommitValidator guarded =
        new CommitValidator(
            validators.getNodeAddresses(),
            round,
            expectedHash,
            expectedCommitHash,
            (author, payload, digest) -> {
              throw new AssertionError("Unexpected seal verification");
            });
    final Commit wrongRound =
        validators
            .getMessageFactory(0)
            .createCommit(ConsensusRoundHelpers.createFrom(round, 0, 1), expectedHash, seal);
    final Commit wrongDigest =
        validators
            .getMessageFactory(0)
            .createCommit(round, Hash.fromHexStringLenient("0x2"), seal);

    assertThat(guarded.validate(wrongRound)).isFalse();
    assertThat(guarded.validate(wrongDigest)).isFalse();
  }
}
'''
    f.write_text(s)
    git('diff','--check')
    (root/'qbft-seal.patch').write_bytes(git('diff'))
