import os,difflib
from pathlib import Path
src=Path(os.environ['SRC'])
core='ethereum/core/src/main/java/org/hyperledger/besu/ethereum/'
patch=open('../besu.patch','w')
def edit(name,*pairs):
 path=core+name+'.java' if '/' in name else 'datatypes/src/main/java/org/hyperledger/besu/datatypes/'+name+'.java'
 old=s=(src/path).read_text()
 for a,b in pairs:
  assert s.count(a)==1,(name,a)
  s=s.replace(a,b)
 Path(Path(path).name).write_text(s)
 patch.writelines(difflib.unified_diff(old.splitlines(True),s.splitlines(True),'a/'+path,'b/'+path))
edit('TransactionType',('DELEGATE_CODE(0x04);','DELEGATE_CODE(0x04), PQ(0x72);'),('EIP1559, BLOB, DELEGATE_CODE);','EIP1559, BLOB, DELEGATE_CODE, PQ);'),('new TransactionType[values().length]','new TransactionType[128]'))
edit('core/Transaction',('case EIP1559 ->','case EIP1559, PQ ->'),
('  private final Optional<Bytes> rawRlp;', '''  private Bytes pqProof = Bytes.EMPTY;
  public Bytes pqProof() { return pqProof; }
  private final Optional<Bytes> rawRlp;'''),
('copiedTx.sender = this.sender;', 'copiedTx.pqProof = pqProof.copy();\n    copiedTx.sender = this.sender;'),
('protected Bytes rawRlp = null;', '''protected Bytes rawRlp = null;
    private Bytes pqProof = Bytes.EMPTY;
    public Builder pqProof(Bytes proof) { pqProof=proof.copy(); return this; }'''),
('this.signature = toCopy.signature;', 'this.signature = toCopy.signature; this.pqProof=toCopy.pqProof;'),
('if (transactionType == null) guessType();\n      return new Transaction(', 'if (transactionType == null) guessType();\n      Transaction built = new Transaction('),
('          sizeForBlockInclusion);\n    }\n\n    public Transaction signAndBuild', '''          sizeForBlockInclusion);
      built.pqProof=pqProof;
      return built;
    }

    public Transaction signAndBuild'''),
('&& Objects.equals(this.signature, that.signature)','&& Objects.equals(this.pqProof,that.pqProof) && Objects.equals(this.signature, that.signature)'))
edit('core/encoding/TransactionEncoder',('TransactionType.ACCESS_LIST,','TransactionType.PQ, NativePQ::encode,\n          TransactionType.ACCESS_LIST,'))
edit('core/encoding/TransactionDecoder',('TransactionType.FRONTIER, FrontierTransactionDecoder::decode,','TransactionType.PQ, NativePQ::decode,\n              TransactionType.FRONTIER, FrontierTransactionDecoder::decode,'))
q='org.hyperledger.besu.ethereum.core.encoding.NativePQ'
# Bind only the synthetic transaction built from CallParameter. Signed submissions
# and block transactions cannot opt into this scope through wire fields or flags.
sim='org.hyperledger.besu.ethereum.transaction.TransactionSimulator'
edit('transaction/TransactionSimulator',
('  private static final SECPSignature FAKE_SIGNATURE', """  private static final ScopedValue<Transaction> SIMULATED = ScopedValue.newInstance();

  public static boolean isSyntheticCall(final Transaction tx) {
    return SIMULATED.isBound() && SIMULATED.get() == tx;
  }

  private static final SECPSignature FAKE_SIGNATURE"""),
('        transactionProcessor.processTransaction(\n            updater,\n            blockHeaderToProcess,',
 '        ScopedValue.where(SIMULATED, transaction).call(() -> transactionProcessor.processTransaction(\n            updater,\n            blockHeaderToProcess,'),
('            accessLocationTracker);\n\n    return Optional.of(new TransactionSimulatorResult(transaction, result));',
 '            accessLocationTracker));\n\n    return Optional.of(new TransactionSimulatorResult(transaction, result));'))
edit('mainnet/MainnetTransactionValidator',('!acceptedTransactionTypes.contains(transactionType)',f'transactionType == TransactionType.PQ ? !acceptedTransactionTypes.contains(TransactionType.EIP1559) : (!{sim}.isSyntheticCall(transaction) || !acceptedTransactionTypes.contains(transactionType))'),('    final SECPSignature signature = transaction.getSignature();',f'''    if (transaction.getType()==TransactionType.PQ) {{
      if (!{q}.verify(transaction)) return ValidationResult.invalid(
          TransactionInvalidReason.INVALID_SIGNATURE,"PQ proof rejected");
      return ValidationResult.valid();
    }}
    final SECPSignature signature = transaction.getSignature();'''),('gasCalculator.transactionIntrinsicGasCost(transaction, baselineGas),',f'gasCalculator.transactionIntrinsicGasCost(transaction, baselineGas) + {q}.charge(transaction),'))
edit('mainnet/MainnetTransactionProcessor',
('gasCalculator.transactionIntrinsicExecutionGas(transaction);',f'gasCalculator.transactionIntrinsicExecutionGas(transaction) + {q}.charge(transaction);'),
('      final Address senderAddress = transaction.getSender();',f'''      if (!{sim}.isSyntheticCall(transaction) && !{q}.stateValid(transaction, worldState)) {{
        return TransactionProcessingResult.invalid(ValidationResult.invalid(
            TransactionInvalidReason.INVALID_SIGNATURE, "PQ registry binding rejected"));
      }}
      final Address senderAddress = transaction.getSender();'''),
('      topLevelSupport.settleSelfDestructs(worldState, effectiveSelfDestructs);',f'''      topLevelSupport.settleSelfDestructs(worldState, effectiveSelfDestructs);
      if (txSucceeded && transaction.getType() == org.hyperledger.besu.datatypes.TransactionType.PQ) {q}.applyOperation(transaction, worldState, blockHeader.getNumber());'''))
# State operations must never be speculatively executed or merged out of order.
edit('mainnet/AbstractBlockProcessor',('if (!context.isSequentialExecutionRequested()) {',
'if (!context.isSequentialExecutionRequested() && transactions.stream().noneMatch(t -> t.getType() == org.hyperledger.besu.datatypes.TransactionType.PQ)) {'))
core=core.replace('ethereum/core/','ethereum/eth/')
edit('eth/transactions/PendingTransaction',('case EIP1559 -> computeEIP1559MemorySize();','case EIP1559 -> computeEIP1559MemorySize();\n          case PQ -> computeEIP1559MemorySize()+transaction.pqProof().size()+64;'))

edit('eth/transactions/TransactionPool',
('  private final Object enableDisableLock = new Object();','  private final Object enableDisableLock = new Object();\n  private final Object pqAdmissionLock = new Object();'),
('''  private AdditionOutcome addTransaction(
      final Transaction baseTransaction,
      final boolean isLocal,
      final boolean hasPriority,
      final byte score) {''', '''  private AdditionOutcome addTransaction(
      final Transaction baseTransaction,
      final boolean isLocal,
      final boolean hasPriority,
      final byte score) {
    synchronized (pqAdmissionLock) {
      return addTransactionLocked(baseTransaction, isLocal, hasPriority, score);
    }
  }
  private AdditionOutcome addTransactionLocked(
      final Transaction baseTransaction,
      final boolean isLocal,
      final boolean hasPriority,
      final byte score) {'''),
('      final Account senderAccount = worldState.get(transaction.getSender());',f'''      if (!{q}.stateValid(transaction, worldState)) {{
        return ValidationResultAndAccount.invalid(TransactionInvalidReason.INVALID_SIGNATURE, "PQ registry binding rejected");
      }}
      final Account senderAccount = worldState.get(transaction.getSender());'''),
('    reAddTransactions(e.getRemovedTransactions());',f'''    reAddTransactions(e.getRemovedTransactions());
    revalidatePqBindings();'''),
('  private void manageDeepChainReorg(',f'''  // Serialize admission and revalidation so a head event cannot miss a concurrent old-key addition.
  private void revalidatePqBindings() {{
    synchronized (pqAdmissionLock) {{
      final PendingTransactions pool = pendingTransactions;
      try (final var worldState = protocolContext.getWorldStateArchive()
          .getWorldState(withBlockHeaderAndNoUpdateNodeHead(protocolContext.getBlockchain().getChainHeadHeader()))
          .orElseThrow()) {{
        revalidatePendingPqBindings(pool, worldState);
      }} catch (Exception ex) {{
        LOG.warn("PQ pending registry revalidation unavailable; clearing pool", ex);
        pool.reset();
      }}
    }}
  }}

  // Exposed for offline conformance with the actual layered pool. The block processor
  // independently checks the exact transaction pre-state; this is only pool hygiene.
  public static int revalidatePendingPqBindings(final PendingTransactions pool,
      final org.hyperledger.besu.evm.worldstate.WorldView worldState) {{
    synchronized (pool) {{
      final var stale = pool.getPendingTransactions().stream()
          .filter(p -> !{q}.stateValid(p.getTransaction(), worldState))
          .sorted((a,b) -> Long.compareUnsigned(b.getTransaction().getNonce(), a.getTransaction().getNonce()))
          .toList();
      if (!stale.isEmpty()) {{
        if (pool.requiresDelegationLimits()) pool.removeInvalidated(stale);
        else pool.reset();
      }}
      return stale.size();
    }}
  }}

  private void manageDeepChainReorg('''))
# Expose explicit PQ authorization metadata instead of placeholder SECP values in RPC.
core=core.replace('ethereum/eth/','ethereum/api/')
edit('api/jsonrpc/internal/results/TransactionBaseResult',
('  private final String s;', '''  private final String s;
  private final String pqKeyVersion;
  private final String pqOperation;
  private final String pqNetwork;
  private final String pqKeyCommitment;'''),
('      this.yParity = Quantity.create(transaction.getYParity());', '      this.yParity = transactionType == TransactionType.PQ ? null : Quantity.create(transaction.getYParity());'),
('    this.r = Quantity.create(transaction.getR());\n    this.s = Quantity.create(transaction.getS());',f'''    final boolean isPq = transactionType == TransactionType.PQ;
    this.r = isPq ? null : Quantity.create(transaction.getR());
    this.s = isPq ? null : Quantity.create(transaction.getS());
    this.pqKeyVersion = isPq ? {q}.keyVersion(transaction) : null;
    this.pqOperation = isPq ? {q}.operation(transaction) : null;
    this.pqNetwork = isPq ? {q}.network(transaction) : null;
    this.pqKeyCommitment = isPq ? {q}.keyCommitment(transaction) : null;'''),
('  @JsonGetter(value = "r")', '''  @JsonInclude(JsonInclude.Include.NON_NULL)
  @JsonGetter(value = "pqKeyVersion") public String getPqKeyVersion() { return pqKeyVersion; }
  @JsonInclude(JsonInclude.Include.NON_NULL)
  @JsonGetter(value = "pqOperation") public String getPqOperation() { return pqOperation; }
  @JsonInclude(JsonInclude.Include.NON_NULL)
  @JsonGetter(value = "pqNetwork") public String getPqNetwork() { return pqNetwork; }
  @JsonInclude(JsonInclude.Include.NON_NULL)
  @JsonGetter(value = "pqKeyCommitment") public String getPqKeyCommitment() { return pqKeyCommitment; }
  @JsonInclude(JsonInclude.Include.NON_NULL)
  @JsonGetter(value = "r")'''),
('  @JsonGetter(value = "s")','  @JsonInclude(JsonInclude.Include.NON_NULL)\n  @JsonGetter(value = "s")'))
