use std::fs::{self, OpenOptions};
use std::io;

/// Win32へ渡す文字列を、OSの文字表現を保持してNUL終端のUTF-16へ変換する。
#[cfg(windows)]
pub fn to_wide(value: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    value.as_ref().encode_wide().chain([0]).collect()
}

/// SQL に補間する識別子として安全な ASCII 英数字と `_` のみを許可する。
///
/// `SQLite` のテーブル名・column名は値バインドできないため、動的 SQL の入口で使う。
pub fn is_sql_identifier(value: &str) -> bool {
    !value.is_empty() && value.chars().all(|character| character.is_ascii_alphanumeric() || character == '_')
}

/// 書き込み中の `VRChat` 生ログも含め、共有読み取りモードでファイルを開く。
///
/// Windows では読み書き・削除共有フラグを付与し、元ログをロックせず読み取りのみ行う。
///
/// # Errors
/// ファイルが存在しない、権限不足、または共有制約により開けない場合に I/O エラーを返す。
pub fn open_file_shared_read(path: &std::path::Path) -> io::Result<fs::File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE};

        OpenOptions::new().read(true).share_mode(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0 | FILE_SHARE_DELETE.0).open(path)
    }

    #[cfg(not(windows))]
    {
        fs::File::open(path)
    }
}

/// ログ1行の無効 UTF-8 バイトだけを置換し、行末の改行を取り除く。
pub fn decode_log_line_lossy(bytes: &[u8]) -> String {
    let line = bytes.strip_suffix(b"\n").unwrap_or(bytes);
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    String::from_utf8_lossy(line).into_owned()
}
