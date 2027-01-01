// SPDX-License-Identifier: Apache-2.0
use std::io::{self, Read, Write};
use pq_receipt::{verify, MAX};
fn main() {
    if std::env::args().nth(1).as_deref() != Some("verify") { std::process::exit(2); }
    let mut data = Vec::new();
    io::stdin().take((MAX+65) as u64).read_to_end(&mut data).unwrap();
    let verdict = if verify(&data) { b"V" } else { b"I" };
    io::stdout().write_all(verdict).unwrap();
}
