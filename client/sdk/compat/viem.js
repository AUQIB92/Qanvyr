// SPDX-License-Identifier: Apache-2.0
// Browser-safe. All key operations remain in the chosen EIP-1193 wallet.
import {defineChain,defineTransaction,defineTransactionReceipt,defineBlock} from 'viem';

const pqType=tx=>tx.type==='0x72'?{type:'pq',typeHex:'0x72'}:{};
const transaction=defineTransaction({format:pqType});
export const pqBesu=defineChain({
  id:73991,name:'PQC-BESU',nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},
  rpcUrls:{default:{http:['http://127.0.0.1:18600']}},
  formatters:{
    transaction,
    transactionReceipt:defineTransactionReceipt({format:pqType}),
    block:defineBlock({format:raw=>({
      transactions:raw.transactions.map(t=>typeof t==='string'?t:transaction.format(t))
    })})
  }
});
