$ErrorActionPreference = 'Continue'
$env:PYTHONIOENCODING = 'utf-8'; $env:PYTHONUTF8 = '1'
pip install -q playwright psutil pillow
Set-DisplayResolution -Width 1280 -Height 800 -Force -ErrorAction SilentlyContinue
python tests/smoke/windows.py
exit $LASTEXITCODE
