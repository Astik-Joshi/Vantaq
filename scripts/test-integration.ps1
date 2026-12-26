param([switch]$Coverage, [switch]$Benchmarks, [switch]$BenchmarksOnly)

$ErrorActionPreference = 'Stop'
if ($Coverage -and $BenchmarksOnly) {
  throw 'Coverage cannot be combined with BenchmarksOnly.'
}
$integrationProject = "vantaq-integration-$([guid]::NewGuid().ToString('N'))"
$composeArgs = @('-p', $integrationProject, '-f', 'docker-compose.integration.yml')
$existingContainers = docker compose @composeArgs ps -a -q
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the isolated integration Compose project.' }
if ($existingContainers) {
  throw 'Existing vantaq-integration containers were found; inspect them manually before running this test script.'
}
$existingNetworks = docker network ls -q --filter "label=com.docker.compose.project=$integrationProject"
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the isolated integration network.' }
if ($existingNetworks) {
  throw 'An existing vantaq-integration network was found; inspect it manually before running this test script.'
}
$existingVolumes = docker volume ls -q --filter "label=com.docker.compose.project=$integrationProject"
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the isolated integration volume.' }
if ($existingVolumes) {
  throw 'An existing integration volume was found; inspect it manually before running this test script.'
}

$env:INTEGRATION_COMPOSE_PROJECT = $integrationProject
$env:INTEGRATION_DATABASE_URL = 'postgresql://vantaq_integration:vantaq_integration@127.0.0.1:55432/vantaq_integration'
$env:INTEGRATION_REDIS_URL = 'redis://127.0.0.1:56379'
$env:DATABASE_URL = $env:INTEGRATION_DATABASE_URL
$createdProject = $false

try {
  $createdProject = $true
  docker compose @composeArgs up -d --wait
  if ($LASTEXITCODE -ne 0) { throw 'Could not start isolated integration services.' }

  pnpm exec prisma generate
  if ($LASTEXITCODE -ne 0) { throw 'Prisma client generation failed.' }

  pnpm exec prisma migrate deploy
  if ($LASTEXITCODE -ne 0) { throw 'Migrations failed on the isolated integration database.' }

  pnpm build
  if ($LASTEXITCODE -ne 0) { throw 'Backend build failed before process integration tests.' }

  $testExitCode = 0
  if (-not $BenchmarksOnly) {
    $testArgs = @('exec', 'vitest', 'run', '--config', 'apps/api/vitest.integration.config.mts')
    if ($Coverage) { $testArgs += '--coverage' }
    pnpm @testArgs
    $testExitCode = $LASTEXITCODE
  }
  if ($testExitCode -eq 0 -and ($Benchmarks -or $BenchmarksOnly)) {
    pnpm exec node apps/api/benchmarks/run.mjs
    $testExitCode = $LASTEXITCODE
  }
}
finally {
  if ($createdProject) {
    docker compose @composeArgs down --volumes
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Could not stop the isolated integration services cleanly.' }
  }
}

if ($null -ne $testExitCode) { exit $testExitCode }
