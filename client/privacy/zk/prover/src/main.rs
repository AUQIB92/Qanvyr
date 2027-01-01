// SPDX-License-Identifier: Apache-2.0
use std::io::{self, Read, Write};
use pq_receipt::verify;
use risc0_zkvm::{compute_image_id, ExecutorEnv, InnerReceipt, LocalProver, Prover, ProverOpts};

fn main() {
    let mut args = std::env::args().skip(1);
    let command=args.next().expect("image or prove");
    let file=args.next().expect("guest image path");
    let bytes=std::fs::read(file).expect("read guest");
    let elf=bytes.as_slice();
    let id = compute_image_id(elf).expect("invalid guest");
    if command=="image" {io::stdout().write_all(id.as_bytes()).unwrap();return}
    assert_eq!(command,"prove");
    // Check the image on the exact bytes about to execute, before reading secrets.
    let expected = args.next().expect("approved image ID");
    assert_eq!(expected, format!("0x{}",id.as_bytes().iter().map(|b|format!("{b:02x}")).collect::<String>()));
    let mut input=Vec::new();
    io::stdin().take(805).read_to_end(&mut input).unwrap();
    assert_eq!(input.len(),804);
    let witness=input.as_slice();
    let env = ExecutorEnv::builder().write_slice(witness).build().unwrap();
    let receipt = LocalProver::new("local").prove_with_opts(env,elf,&ProverOpts::succinct()).unwrap().receipt;
    receipt.verify(id).unwrap();
    use risc0_zkvm::{MaybePruned,sha::Digestible};
    let InnerReceipt::Succinct(mut proof) = receipt.inner else {panic!("STARK required")};
    proof.claim=MaybePruned::Pruned(proof.claim.digest());
    let out = [id.as_bytes(),receipt.journal.bytes.as_slice(),&borsh::to_vec(&proof).unwrap()].concat();
    assert!(verify(&out));
    io::stdout().write_all(&out).unwrap();
}
