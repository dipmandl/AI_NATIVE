const { chromium } = require('@playwright/test');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const dashboardDirectory = path.join(projectRoot, 'product_release_dashboard');
const port = 4173;
const baseUrl = `http://127.0.0.1:${port}`;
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
  const server = spawn('C:\\Program Files\\Python313\\python.exe', [
    '-m', 'http.server', String(port), '--directory', dashboardDirectory
  ], { cwd: projectRoot, stdio: 'ignore' });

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

    await check('No browser console or network errors', async () => {
      if (consoleErrors.length) throw new Error(`Console errors: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
      if (failedRequests.length) throw new Error(`Failed requests: ${failedRequests.join(' | ')}`);
    });

    await browser.close();
  } finally {
    server.kill();
  }

  const failedTests = tests.filter(test => test.status === 'FAIL');
  const smokeStatus = failedTests.length === 0 ? 'PASS' : 'FAIL';
  const smokeSummary = smokeStatus === 'PASS'
    ? `All ${tests.length} dashboard smoke tests passed`
    : failedTests.map(test => `${test.name}: ${test.error}`).join('; ');

  const smokeResult = {
    deploymentId,
    completedAt,
    service: 'product-release-dashboard',
    environment: 'production',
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

  const prompt = `/analyze-deployment ${deploymentId}\n` +
    `Evidence package: ${evidencePath}\n` +
    'Run the ordered agent pipeline and write artifacts to reports/<deployment-id>/ using stable filenames.\n' +
    'Start with smoke-test results, correlate local logs and server-health evidence, compare supplied releases, perform RCA, recommend fixes, and publish 08-report.md.';

  const claudeCommand = process.platform === 'win32' ? 'claude.cmd' : 'claude';
  const claude = spawnSync(claudeCommand, [
    '--print', prompt,
    '--permission-mode', 'acceptEdits',
    '--output-format', 'text'
  ], { cwd: projectRoot, encoding: 'utf8', timeout: 600000 });

  if (claude.stdout) process.stdout.write(claude.stdout);
  if (claude.stderr) process.stderr.write(claude.stderr);

  if (claude.status !== 0) {
    console.error('Claude agent pipeline failed. Generating deterministic fallback report.');

    const pythonExecutable = 'C:\\Program Files\\Python313\\python.exe';
    const analyzer = spawnSync(pythonExecutable, [
      'src/analyze.py',
      '--deployment-id', deploymentId,
      '--service', 'product-release-dashboard',
      '--environment', 'production',
      '--current-version', evidence.currentVersion,
      '--previous-version', evidence.previousVersion,
      '--deployment-completed-at', timestamp,
      '--smoke-status', smokeStatus,
      '--smoke-summary', smokeSummary,
      '--provider', 'local'
    ], { cwd: projectRoot, encoding: 'utf8' });

    if (analyzer.stdout) process.stdout.write(analyzer.stdout);
    if (analyzer.stderr) process.stderr.write(analyzer.stderr);
    if (analyzer.status !== 0) process.exit(analyzer.status || 1);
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
