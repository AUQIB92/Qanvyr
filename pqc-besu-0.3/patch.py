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
edit('TransactionType',('DELEGATE_CODE(0x04);','DELEGATE_CODE(0x04), PQ(0x71);'),('EIP1559, BLOB, DELEGATE_CODE);','EIP1559, BLOB, DELEGATE_CODE, PQ);'),('new TransactionType[values().length]','new TransactionType[128]'))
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
edit('mainnet/MainnetTransactionValidator',('!acceptedTransactionTypes.contains(transactionType)','transactionType != TransactionType.PQ || !acceptedTransactionTypes.contains(TransactionType.EIP1559)'),('    final SECPSignature signature = transaction.getSignature();',f'''    if (transaction.getType()==TransactionType.PQ) {{
      if (!{q}.verify(transaction)) return ValidationResult.invalid(
          TransactionInvalidReason.INVALID_SIGNATURE,"PQ proof rejected");
      return ValidationResult.valid();
    }}
    final SECPSignature signature = transaction.getSignature();'''),('gasCalculator.transactionIntrinsicGasCost(transaction, baselineGas),',f'gasCalculator.transactionIntrinsicGasCost(transaction, baselineGas) + {q}.charge(transaction),'))
edit('mainnet/MainnetTransactionProcessor',('gasCalculator.transactionIntrinsicExecutionGas(transaction);',f'gasCalculator.transactionIntrinsicExecutionGas(transaction) + {q}.charge(transaction);'))
core=core.replace('ethereum/core/','ethereum/eth/')
edit('eth/transactions/PendingTransaction',('case EIP1559 -> computeEIP1559MemorySize();','case EIP1559 -> computeEIP1559MemorySize();\n          case PQ -> computeEIP1559MemorySize()+transaction.pqProof().size()+64;'))
