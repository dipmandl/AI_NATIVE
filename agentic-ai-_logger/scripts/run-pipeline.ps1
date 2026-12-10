param(
    [string]$DeploymentId = "dashboard-$([DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))",
    [string]$CurrentVersion = "unknown",
    [string]$PreviousVersion = "unknown",
    [string]$DeploymentCompletedAt = ([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')),
    [ValidateSet('local', 'azure', 'aws')]
    [string]$Provider = 'local',
    [string]$ApplicationUrl = '',
    [string]$ServiceName = 'product-release-dashboard',
    [string]$Environment = 'local',
    [string]$PythonExecutable = 'C:\Program Files\Python313\python.exe'
)

$env:DEPLOYMENT_ID = $DeploymentId
$env:CURRENT_VERSION = $CurrentVersion
$env:PREVIOUS_VERSION = $PreviousVersion
$env:DEPLOYMENT_COMPLETED_AT = $DeploymentCompletedAt
$env:LOG_PROVIDER = $Provider
$env:APPLICATION_URL = $ApplicationUrl
$env:SERVICE_NAME = $ServiceName
$env:ENVIRONMENT = $Environment
$env:PYTHON_EXECUTABLE = $PythonExecutable

node scripts/run-deployment-analysis.js
exit $LASTEXITCODE
