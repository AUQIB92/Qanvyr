fn main() {
    assert!(std::env::var_os("RISC0_SKIP_BUILD").is_none(), "Guest compilation is required");
    risc0_build::embed_methods();
}
