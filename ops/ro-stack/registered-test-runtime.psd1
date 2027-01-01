# Registered isolated test runtime (product decision 2026-09-29).
# runtime-sentinel.ps1 and runtime-guard.ps1 exempt exactly one login, char and
# map server running from Root and listening only on these ports. Removing this
# file restores the strict single-runtime policy.
@{
  Name = 'ghost-island-test'
  Root = 'C:\Users\Administrator\ghost-island-test\rathena'
  Ports = @{ login = 16901; char = 16122; map = 15122 }
}

