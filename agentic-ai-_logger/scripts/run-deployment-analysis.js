const { chromium } = require('@playwright/test');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { runAgents, writeMetrics } = require('./run-agents');

const projectRoot = path.resolve(__dirname, '..');
const dashboardDirectory = path.join(projectRoot, 'product_release_dashboard');
const pipelineConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, 'config', 'pipeline.json'), 'utf8'));
const provider = process.env.LOG_PROVIDER || pipelineConfig.provider || 'local';
const serviceName = process.env.SERVICE_NAME || pipelineConfig.application.service;
const environmentName = process.env.ENVIRONMENT || pipelineConfig.application.environment;
const port = Number(process.env.LOCAL_APP_PORT || 4173);
const configuredUrl = process.env.APPLICATION_URL || pipelineConfig.application.baseUrl || '';
const baseUrl = provider === 'local'
  ? `http://127.0.0.1:${port}`
  : configuredUrl;
const deploymentId = process.env.DEPLOYMENT_ID || `dashboard-${Date.now()}`;
const completedAt = process.env.DEPLOYMENT_COMPLETED_AT || new Date().toISOString();

function waitForServer(timeoutMs = 15000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = async () => {
      try {
        const response = await fetch(baseUrl);
        if (response.ok) return resolve();
      } catch {}
      if (Date.now() - started >= timeoutMs) {
        return reject(new Error(`Dashboard did not start at ${baseUrl}`));
      }
      setTimeout(check, 250);
    };
    check();
  });
}

async function run() {
  let server = null;
  if (provider === 'local') {
    const pythonExecutable = process.env.PYTHON_EXECUTABLE || 'C:\\Program Files\\Python313\\python.exe';
    server = spawn(pythonExecutable, ['server.py'], {
      cwd: projectRoot,
      env: { ...process.env, APP_HOST: '127.0.0.1', APP_PORT: String(port), APP_ENVIRONMENT: 'local' },
      stdio: 'ignore'
    });
  } else if (!baseUrl) {
    throw new Error(`APPLICATION_URL is required for provider '${provider}'.`);
  }

  const browserEvents = [];
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const tests = [];

  try {
    await waitForServer();
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('requestfailed', request => {
      failedRequests.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText || 'failed'}`);
    });

    async function check(name, action) {
      try {
        await action();
        tests.push({ name, status: 'PASS' });
      } catch (error) {
        tests.push({ name, status: 'FAIL', error: error.message });
      }
    }

    await check('Dashboard loads', async () => {
      const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      if (!response || !response.ok()) throw new Error(`Unexpected HTTP status: ${response?.status()}`);
      await page.getByRole('heading', { name: 'Release Notes Dashboard' }).waitFor();
    });

    await check('Release form is visible', async () => {
      await page.getByRole('heading', { name: 'Create a Release Note' }).waitFor();
      await page.locator('#product').waitFor();
    });

    await check('Team name is required', async () => {
      await page.locator('#product').fill('Smoke API');
      await page.locator('#version').fill('v9.9.1');
      await page.locator('#title').fill('Automated smoke release');
      await page.locator('#description').fill('Created automatically by the deployment pipeline.');
      await page.locator('#releaseDate').fill('2026-12-08');
      await page.getByRole('button', { name: 'Add Release Note' }).click();
      await page.getByText('Team name is required.').waitFor();
    });

    await check('Release note can be created', async () => {
      await page.locator('#teamName').fill('Deployment Team');
      await page.getByRole('button', { name: 'Add Release Note' }).click();
      await page.getByText('Automated smoke release').waitFor();
    });

    await check('Edit API failure is detected', async () => {
      const releaseCard = page.locator('.release-card').filter({ hasText: 'Automated smoke release' });
      await releaseCard.getByRole('button', { name: 'Edit' }).click();
      await page.getByRole('button', { name: 'Update Release Note' }).click();
      await page.getByText('Edit failed: release update service is unavailable.').waitFor();
    });

    await check('Delete API failure is detected', async () => {
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: 'Delete' }).first().click();
      await page.getByText('Delete failed: release deletion service is unavailable.').waitFor();
    });

    await check('No browser console or unexpected network errors', async () => {
      const unexpectedConsoleErrors = consoleErrors.filter(message =>
        !message.includes('503') || (!message.includes('/api/release/edit') && !message.includes('/api/release/delete'))
      );
      if (unexpectedConsoleErrors.length) throw new Error(`Console errors: ${unexpectedConsoleErrors.join(' | ')}`);
      if (pageErrors.length) throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
      const unexpectedRequests = failedRequests.filter(request =>
        !request.includes('/api/release/edit') && !request.includes('/api/release/delete')
      );
      if (unexpectedRequests.length) throw new Error(`Failed requests: ${unexpectedRequests.join(' | ')}`);
    });

    await browser.close();
  } finally {
    if (server) server.kill();
  }

  const failedTests = tests.filter(test => test.status === 'FAIL');
  const smokeStatus = failedTests.length === 0 ? 'PASS' : 'FAIL';
  const smokeSummary = smokeStatus === 'PASS'
    ? `All ${tests.length} dashboard smoke tests passed`
    : failedTests.map(test => `${test.name}: ${test.error}`).join('; ');

  const smokeResult = {
    deploymentId,
    completedAt,
    service: serviceName,
    environment: environmentName,
    status: smokeStatus,
    summary: smokeSummary,
    tests,
    browserEvidence: { consoleErrors, pageErrors, failedRequests }
  };

  const reportDirectory = path.join(projectRoot, 'reports', deploymentId);
  fs.mkdirSync(reportDirectory, { recursive: true });
  fs.writeFileSync(path.join(reportDirectory, 'smoke-results.json'), JSON.stringify(smokeResult, null, 2));

  const timestamp = smokeResult.completedAt;
  const evidence = {
    mode: 'analyze-deployment',
    deploymentId,
    deploymentCompletedAt: timestamp,
    service: 'product-release-dashboard',
    environment: 'production',
    currentVersion: process.env.CURRENT_VERSION || 'unknown',
    previousVersion: process.env.PREVIOUS_VERSION || 'unknown',
    smokeTests: smokeResult,
    evidencePaths: {
      smokeResults: path.join(reportDirectory, 'smoke-results.json'),
      localLogs: path.join(projectRoot, 'logs', 'application.jsonl')
    },
    serverHealth: {
      baseUrl,
      responsive: true,
      hostPlatform: process.platform,
      cpuCount: require('os').cpus().length,
      loadAverage: require('os').loadavg(),
      freeMemoryBytes: require('os').freemem(),
      totalMemoryBytes: require('os').totalmem()
    }
  };

  const evidencePath = path.join(reportDirectory, 'evidence.json');
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));

  if (process.env.SMOKE_ONLY === '1') {
    process.stdout.write(JSON.stringify(smokeResult, null, 2));
    return;
  }

  const outcome = runAgents({ deploymentId, evidencePath });

  if (!outcome.ok) {
    const reason = outcome.error || `exit code ${outcome.status}`;
    console.error(`Claude agent pipeline failed: ${reason}`);
    if (process.env.ALLOW_FALLBACK !== '1') {
      console.error('Deterministic fallback is disabled. Set ALLOW_FALLBACK=1 to enable src/analyze.py.');
      process.exit(outcome.status || 1);
    }
    console.error('Generating deterministic fallback report.');

    const pythonExecutable = process.env.PYTHON_EXECUTABLE || 'C:\\Program Files\\Python313\\python.exe';
    const analyzer = spawnSync(pythonExecutable, [
      'src/analyze.py',
      '--deployment-id', deploymentId,
      '--service', serviceName,
      '--environment', environmentName,
      '--current-version', evidence.currentVersion,
      '--previous-version', evidence.previousVersion,
      '--deployment-completed-at', timestamp,
      '--smoke-status', smokeStatus,
      '--smoke-summary', smokeSummary,
      '--provider', provider
    ], { cwd: projectRoot, encoding: 'utf8' });

    if (analyzer.stdout) process.stdout.write(analyzer.stdout);
    if (analyzer.stderr) process.stderr.write(analyzer.stderr);
    if (analyzer.status !== 0) process.exit(analyzer.status || 1);
    writeMetrics(deploymentId, { mode: 'fallback', ok: true, durationMs: null, fallbackReason: outcome.error || `exit code ${outcome.status}` });
  }

  const pythonExecutable = process.env.PYTHON_EXECUTABLE || 'C:\\Program Files\\Python313\\python.exe';
  const jira = spawnSync(pythonExecutable, [
    'src/jira_connector.py',
    '--deployment-id', deploymentId,
    '--report-path', path.join('reports', deploymentId, '08-report.md'),
    '--evidence-path', evidencePath
  ], { cwd: projectRoot, encoding: 'utf8', env: process.env });

  if (jira.stdout) process.stdout.write(jira.stdout);
  if (jira.stderr) process.stderr.write(jira.stderr);
  if (jira.status !== 0) {
    throw new Error(`Jira integration failed with exit code ${jira.status}`);
  }
}

function pythonAnalyzerOutput(executable, result) {
  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  return '';
}

run().catch(error => {
  console.error(error.stack || error.message);
  process.exit(1);
});
