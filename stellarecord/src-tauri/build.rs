use std::fs::OpenOptions;
use std::path::PathBuf;

#[allow(clippy::print_stdout)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    // 単一 Cargo ワークスペース並列ビルドで tauri_build が共有 target/<profile> へ
    // 同名リソース（THIRD_PARTY_LICENSES.txt 等）を同時コピーして Windows の os error 32 を起こすのを防ぐ。
    let out_dir = PathBuf::from(std::env::var("OUT_DIR")?);
    let resource_copy_lock = if let Some(profile_dir) = out_dir.ancestors().nth(3) {
        let lock_file = OpenOptions::new().create(true).read(true).write(true).truncate(false).open(profile_dir.join(".tauri-build-resources.lock"))?;
        lock_file.lock()?;
        Some(lock_file)
    } else {
        None
    };

    tauri_build::build();
    drop(resource_copy_lock);
    // unit test から既存の manifest resource をリンクするため、生成先だけを検索先に加える。
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rustc-link-search=native={}", out_dir.display());
    }
    // Windows MSVC の release ビルドでは link.exe の既定 /DEBUG による .pdb 出力を抑止する。
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") && std::env::var("PROFILE").as_deref() == Ok("release") {
        println!("cargo:rustc-link-arg-bins=/DEBUG:NONE");
    }
    Ok(())
}
