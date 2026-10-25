export function powerShellExecutable(platform = process.platform) {
  return platform === 'win32' ? 'powershell.exe' : 'pwsh';
}
