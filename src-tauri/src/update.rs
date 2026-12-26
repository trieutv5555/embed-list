//! Tự cập nhật: tải file từ trang phát hành, kiểm tra mã SHA-256 mà GitHub công bố rồi cài đè.

use std::path::{Path, PathBuf};

const FROM: &str = "https://github.com/trieutv5555/embed-list/releases/download/";

/// Chỉ nhận file từ đúng trang phát hành của app.
pub fn allowed(url: &str) -> bool {
    url.strip_prefix(FROM).is_some_and(|p| !p.contains("..") && p.split('/').count() == 2 && !p.contains(['?', '#', '\\']))
}

/// Bản cài có uninstall.exe nằm cạnh file chạy, bản portable thì không.
pub fn kind(dir: &Path) -> &'static str {
    if dir.join("uninstall.exe").is_file() { "setup" } else { "portable" }
}

pub fn sha256(b: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect()
}

/// Bản portable: giải nén ra chỗ tạm trước, chờ app thoát rồi mới chép đè. Thư mục `data` không có trong file nén nên giữ nguyên.
/// Đường dẫn truyền qua biến môi trường để tên thư mục có dấu nháy hay dấu cách không làm hỏng lệnh.
const PORTABLE: &str = r#"
$ErrorActionPreference = 'Stop'
$new = Join-Path $env:EL_TMP 'moi'
try {
  if (Test-Path -LiteralPath $new) { Remove-Item -LiteralPath $new -Recurse -Force }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($env:EL_ZIP, $new)
  if (-not (Test-Path -LiteralPath (Join-Path $new 'embed-list.exe'))) { throw 'thieu file' }
  Wait-Process -Id $env:EL_PID -Timeout 30 -ErrorAction SilentlyContinue
  foreach ($i in 1..10) {
    try { Copy-Item -Path (Join-Path $new '*') -Destination $env:EL_DIR -Recurse -Force; break } catch { if ($i -eq 10) { throw }; Start-Sleep -Milliseconds 700 }
  }
} catch { $_ | Out-File (Join-Path $env:EL_TMP 'loi.txt') }
Start-Process -FilePath (Join-Path $env:EL_DIR 'embed-list.exe')
Remove-Item -LiteralPath $new -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $env:EL_ZIP -Force -ErrorAction SilentlyContinue
"#;

/// Lưu file đã tải và chạy phần cài. Người gọi phải thoát app ngay sau đó.
pub fn install(file: &[u8], dir: &Path, temp: &Path) -> std::io::Result<()> {
    let tmp: PathBuf = temp.join("EmbedList-cap-nhat");
    std::fs::create_dir_all(&tmp)?;
    let mut cmd = if kind(dir) == "setup" {
        let exe = tmp.join("EmbedList-setup.exe");
        std::fs::write(&exe, file)?;
        let mut c = std::process::Command::new(exe);
        // /P: chỉ hiện thanh tiến trình; /R: cài xong mở lại app; /UPDATE: giữ nguyên lối tắt và dữ liệu.
        c.args(["/P", "/R", "/UPDATE"]);
        c
    } else {
        let zip = tmp.join("EmbedList-portable.zip");
        std::fs::write(&zip, file)?;
        let mut c = std::process::Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-Command", PORTABLE]);
        // App mở từ PowerShell 7 thì biến này trỏ sang thư viện của nó, PowerShell có sẵn trong Windows dùng không được.
        c.env_remove("PSModulePath");
        c.env("EL_ZIP", zip).env("EL_TMP", &tmp).env("EL_DIR", dir).env("EL_PID", std::process::id().to_string());
        c
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // Không hiện cửa sổ dòng lệnh.
    }
    cmd.current_dir(&tmp).spawn().map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_own_releases() {
        assert!(allowed("https://github.com/trieutv5555/embed-list/releases/download/v0.9.1/EmbedList-setup.exe"));
        for u in ["https://github.com/khac/embed-list/releases/download/v1/a.exe", "http://github.com/trieutv5555/embed-list/releases/download/v1/a.exe",
            "https://github.com/trieutv5555/embed-list/releases/download/../../../khac/a/b.exe", "https://github.com/trieutv5555/embed-list/releases/download/v1/a.exe?x", ""] {
            assert!(!allowed(u), "{u}");
        }
        assert_eq!(sha256(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    /// Chạy thật phần cài trên Windows: tests/update.ps1.
    #[test]
    #[ignore]
    fn install_for_test() {
        let var = |k: &str| PathBuf::from(std::env::var(k).unwrap());
        install(&std::fs::read(var("UPDATE_FILE")).unwrap(), &var("UPDATE_DIR"), &std::env::temp_dir()).unwrap();
    }
}
