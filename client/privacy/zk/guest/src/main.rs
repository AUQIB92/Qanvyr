// SPDX-License-Identifier: Apache-2.0
#![cfg_attr(not(test), no_main)]
mod transition;
#[cfg(not(test))]
use risc0_zkvm::guest::env;
#[cfg(not(test))]
risc0_zkvm::guest::entry!(main);

#[cfg(not(test))]
fn main() {
    // 148 bytes of arguments, 16 commitments and two account openings.
    let mut input = [0u8; 804];
    env::read_slice(&mut input);
    env::commit_slice(&transition::execute(&mut input));
}

#[cfg(test)]
mod tests {
    use super::transition::execute;
    use std::process::Command;
    use sha2::{Digest, Sha256};

    fn fixture() -> ([u8;804],[u8;168]) {
        let result = Command::new("node")
            .args(["--input-type=module","-e",
                "import {vector} from '../preflight.mjs'; const {input,journal}=vector(); process.stdout.write(Buffer.concat([input,journal]));"])
            .output().expect("Node required for independent journal vector");
        assert!(result.status.success());
        (result.stdout[..804].try_into().unwrap(), result.stdout[804..].try_into().unwrap())
    }

    #[test]
    fn journal_matches_independent_client(){
        let (mut input,expected)=fixture();
        assert_eq!(execute(&mut input),expected);
    }

    #[test]
    fn invalid_openings_and_spends(){
        let (input,_)=fixture();
        for (pos,value) in [(71,0),(72,16),(73,0),(74,1),(83,0),(83,51),(84,0),(148,0),(660,0),(732,0)]{
            let mut bad=input;
            bad[pos]=if bad[pos]==value {value^1} else {value};
            assert!(std::panic::catch_unwind(move ||execute(&mut bad)).is_err(),"offset {pos}");
        }
    }

    #[test]
    fn credit_overflow_with_matching_opening(){
        let (mut input,_)=fixture();
        input[764..772].fill(255);
        let leaf=Sha256::new().chain_update(b"PQZ1/leaf")
            .chain_update(&input[..64]).chain_update([1]).chain_update(&input[732..]).finalize();
        input[180..212].copy_from_slice(&leaf);
        assert!(std::panic::catch_unwind(move ||execute(&mut input)).is_err());
    }
}
