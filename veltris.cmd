@echo off
setlocal DisableDelayedExpansion
if not exist "%~dp0runtime\bun.exe" (
  echo {"schemaVersion":1,"ok":false,"error":{"code":"runtime_missing","message":"Bundled Bun runtime is missing. Verify and reinstall the portable package."}}
  exit /b 1
)
"%~dp0runtime\bun.exe" --no-env-file --no-install "%~dp0tools\portable-first.ts" %*
exit /b %ERRORLEVEL%