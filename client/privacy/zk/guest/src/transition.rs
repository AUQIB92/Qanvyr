// SPDX-License-Identifier: Apache-2.0
use sha2::{Digest, Sha256};

fn hash(parts: &[&[u8]]) -> [u8;32] {
    let mut h = Sha256::new();
    for part in parts { h.update(part); }
    h.finalize().into()
}
fn number(b: &[u8]) -> u64 { u64::from_be_bytes(b.try_into().unwrap()) }

// Shared with the host-side conformance runner. No guest syscalls here.
pub fn execute(input: &mut [u8;804]) -> [u8;168] {
    let (args, rest) = input.split_at_mut(148);
    let (ledger, rows) = rest.split_at_mut(512);
    let domain = &args[..64];
    let seq = number(&args[64..72]);
    let from = args[72];
    let to = args[73];
    assert!(from != to && from < 16 && to < 16);
    assert_eq!(&args[74..76], &[0,0]);
    let amount = number(&args[76..84]);
    assert!(amount > 0 && seq > 0);
    let owner = hash(&[b"PQZ1/owner",domain,&args[84..116]]);
    assert_eq!(owner.as_slice(), &rows[..32]);
    let old = hash(&[b"PQZ1/state",domain,&(seq-1).to_be_bytes(),ledger]);
    let record = hash(&[b"PQZ1/receipt",&args[..84],&args[116..148],&old]);
    for (index,row) in [from,to].into_iter().zip(rows.chunks_exact_mut(72)) {
        let pos = usize::from(index)*32;
        let leaf = hash(&[b"PQZ1/leaf",domain,&[index],row]);
        assert_eq!(leaf.as_slice(), &ledger[pos..pos+32]);
        let balance = number(&row[32..40]);
        let updated = if index == from {
            balance.checked_sub(amount).unwrap()
        } else {
            balance.checked_add(amount).unwrap()
        };
        let salt = hash(&[b"PQZ1/salt",&args[116..148],&record,&[index]]);
        row[32..40].copy_from_slice(&updated.to_be_bytes());
        row[40..72].copy_from_slice(&salt);
        let next = hash(&[b"PQZ1/leaf",domain,&[index],row]);
        ledger[pos..pos+32].copy_from_slice(&next);
    }
    let new = hash(&[b"PQZ1/state",domain,&seq.to_be_bytes(),ledger]);
    let mut journal = [0u8;168];
    journal[..64].copy_from_slice(domain);
    journal[64..96].copy_from_slice(&old);
    journal[96..128].copy_from_slice(&new);
    journal[128..160].copy_from_slice(&record);
    journal[160..].copy_from_slice(&seq.to_be_bytes());
    journal
}
