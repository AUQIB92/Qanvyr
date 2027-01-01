// SPDX-License-Identifier: Apache-2.0
use std::{fs::OpenOptions, io::Write};
#[allow(dead_code)]
mod methods {
    include!(concat!(env!("OUT_DIR"), "/methods.rs"));
}
fn main() {
    assert!(!methods::PQ_TRANSFER_ELF.is_empty());
    let path = std::env::args_os().nth(1).expect("output path required");
    let mut output = OpenOptions::new().write(true).create_new(true).open(path).unwrap();
    output.write_all(methods::PQ_TRANSFER_ELF).unwrap();
    output.sync_all().unwrap();
    print!("0x");
    for word in methods::PQ_TRANSFER_ID {
        for b in word.to_le_bytes() {print!("{b:02x}");}
    }
    println!();
}
