// SPDX-License-Identifier: Apache-2.0
use risc0_zkvm::{InnerReceipt, Receipt, ReceiptClaim, SuccinctReceipt};


pub const MAX: usize = 1_048_576;

// Pinned risc0-zkvm 3.2.0 Borsh layout. Bound every variable-length field
// before Borsh allocates. A pruned claim transmits only the claim digest.
// Receipt::verify independently reconstructs the claim for our image + journal.
fn bounded_proof(bytes: &[u8]) -> bool {
    let Some(prefix)=bytes.get(..4) else { return false };
    let count=u32::from_le_bytes(prefix.try_into().unwrap()) as usize;
    if !(32..=MAX/4).contains(&count) {return false}
    let Some(tail)=bytes.get(4+4*count..) else {return false};
    // control ID, pruned claim, suite, parameters, index and eight siblings.
    tail.len()==32+33+4+9+32+4+4+8*32
        && tail[32]==1
        && tail[65..69]==9u32.to_le_bytes()
        && &tail[69..78]==b"poseidon2"
        && tail[111..114]==[0;3]
        && tail[114..118]==8u32.to_le_bytes()
}
pub fn verify(data: &[u8]) -> bool {
    // Pinned image words (little endian), network + header, canonical STARK.
    if data.len() <= 200 || data.len() > MAX+64 || !bounded_proof(&data[200..]) {return false}
    let image: [u32;8] = std::array::from_fn(|i| u32::from_le_bytes(data[i*4..i*4+4].try_into().unwrap()));
    let Ok(proof) = borsh::from_slice::<SuccinctReceipt<ReceiptClaim>>(&data[200..]) else {return false};
    if borsh::to_vec(&proof).ok().as_deref() != Some(&data[200..]) {return false}
    Receipt::new(InnerReceipt::Succinct(proof),data[32..200].to_vec()).verify(image).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    // This is a structurally valid serialization with an invalid seal.
    #[test]
    fn pinned_layout_round_trip_and_rejection() {
        let mut bytes = vec![0u8; 4+128+374];
        bytes[..4].copy_from_slice(&32u32.to_le_bytes());
        let tail=&mut bytes[132..];
        tail[32]=1;
        tail[65..69].copy_from_slice(&9u32.to_le_bytes());
        tail[69..78].copy_from_slice(b"poseidon2");
        tail[114..118].copy_from_slice(&8u32.to_le_bytes());
        assert!(bounded_proof(&bytes));
        let parsed=borsh::from_slice::<SuccinctReceipt<ReceiptClaim>>(&bytes).unwrap();
        assert_eq!(borsh::to_vec(&parsed).unwrap(),bytes);
        let mut data=vec![0u8;200];
        data.extend_from_slice(&bytes);
        assert!(!verify(&data));
        for pos in [3,132+32,132+65,132+69,132+111,132+114] {
            let mut bad=bytes.clone();
            bad[pos]^=1;
            assert!(!bounded_proof(&bad));
        }
        for len in 0..bytes.len(){assert!(!bounded_proof(&bytes[..len]));}
        bytes.push(0);
        assert!(!bounded_proof(&bytes));
    }
}
