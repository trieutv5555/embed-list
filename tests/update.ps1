# Thử tự cập nhật thật trên Windows: cài bản hiện tại, rồi chạy đúng phần cài của app đè lên. Chạy sau khi build, cần out/.
$ErrorActionPreference = 'Stop'
$bad = 0
function Check($ok, $name) { if ($ok) { "SMOKE ĐƯỢC $name" } else { "SMOKE HỎNG $name"; $script:bad++ } }
function Update-App($file, $dir) {
  $env:UPDATE_FILE = (Resolve-Path $file).Path; $env:UPDATE_DIR = $dir
  cargo test --locked --quiet --manifest-path src-tauri/Cargo.toml install_for_test -- --ignored
  if ($LASTEXITCODE) { throw 'không chạy được phần cài' }
}
function Wait-App($dir) { foreach ($i in 1..60) { $p = Get-Process embed-list -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$dir*" }; if ($p) { return $p }; Start-Sleep 1 } }
function Spoil($dir) { Set-Content "$dir\mpv\vulkan-1.dll" 'cu'; New-Item -ItemType Directory -Force "$dir\data" | Out-Null; Set-Content "$dir\data\library.json" '{"version":1,"items":[],"settings":{"volume":33}}' }
function Same($dir) { ((Get-Item "$dir\mpv\vulkan-1.dll").Length -gt 1000) -and ((Get-Content -Raw "$dir\data\library.json") -match '"volume":\s*33') }

# Bản cài
Start-Process -Wait out/EmbedList-setup.exe '/S'
$dir = (Get-ChildItem $env:LOCALAPPDATA -Directory -Filter 'Embed List*' | Where-Object { Test-Path "$($_.FullName)\embed-list.exe" } | Select-Object -First 1).FullName
"Cài vào: $dir"
Check (Test-Path "$dir\uninstall.exe") 'nhận ra bản cài'
Spoil $dir
$old = Start-Process "$dir\embed-list.exe" -PassThru; Start-Sleep 8
Update-App out/EmbedList-setup.exe $dir
Start-Sleep 5; $p = Wait-App $dir
Check ($p -and $p.Id -ne $old.Id) 'bản cài: cài đè lúc app đang mở rồi tự mở lại'
Start-Sleep 5; Check (Same $dir) 'bản cài: thay file, giữ dữ liệu'
Get-Process embed-list -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2

# Bản portable, thư mục có dấu cách, dấu nháy, tiếng Việt
$dir = "$env:RUNNER_TEMP\Thư mục 'phim' của tôi"
Expand-Archive out/EmbedList-portable.zip $dir; Spoil $dir
Update-App out/EmbedList-portable.zip $dir
$p = Wait-App $dir
Check $p 'portable: tự mở lại'
Start-Sleep 5; Check (Same $dir) 'portable: thay file, giữ dữ liệu'
Get-Content "$env:TEMP\EmbedList-cap-nhat\loi.txt" -ErrorAction SilentlyContinue
Get-Process embed-list -ErrorAction SilentlyContinue | Stop-Process -Force
exit $bad
