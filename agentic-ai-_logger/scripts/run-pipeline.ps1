param(
    [string]$DeploymentId = "dashboard-$([DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))",
    [string]$CurrentVersion = "unknown",
    [string]$PreviousVersion = "unknown",
    [string]$DeploymentCompletedAt = ([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))
)

$env:DEPLOYMENT_ID = $DeploymentId
$env:CURRENT_VERSION = $CurrentVersion
$env:PREVIOUS_VERSION = $PreviousVersion
$env:DEPLOYMENT_COMPLETED_AT = $DeploymentCompletedAt

node scripts/run-deployment-analysis.js
exit $LASTEXITCODE
