param(
    [Parameter(Mandatory=$true)][string]$DeploymentId,
    [string]$PythonExecutable = 'C:\Program Files\Python313\python.exe'
)

& $PythonExecutable 'src/jira_connector.py' `
    --deployment-id $DeploymentId `
    --report-path "reports/$DeploymentId/08-report.md" `
    --evidence-path "reports/$DeploymentId/evidence.json"

exit $LASTEXITCODE
