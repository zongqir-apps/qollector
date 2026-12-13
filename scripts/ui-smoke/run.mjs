import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywrightAndBrowser } from './browserResolver.mjs';
import { runNormalSuite } from './normalSuite.mjs';
import { runMiniSuite, runThemeAndLocaleMatrix } from './miniAndMatrixSuite.mjs';
import { runContentTypesAndCopySuite } from './contentTypesAndCopySuite.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_OUTPUT_DIR = path.join(ROOT_DIR, 'output', 'playwright', 'smoke');

function parseArgs(argv) {
  const opts = {
    outputDir: DEFAULT_OUTPUT_DIR,
    reportPath: null,
    port: process.env.UI_SMOKE_PORT || '4179',
    skipServer: process.env.UI_SMOKE_SKIP_SERVER === '1',
    baseUrl: process.env.UI_SMOKE_BASE_URL || null,
  };
  for (const arg of argv) {
    if (arg.startsWith('--output=')) opts.outputDir = path.resolve(arg.slice('--output='.length));
    if (arg.startsWith('--report=')) opts.reportPath = path.resolve(arg.slice('--report='.length));
    if (arg.startsWith('--port=')) opts.port = arg.slice('--port='.length);
    if (arg === '--skip-server') opts.skipServer = true;
    if (arg.startsWith('--base-url=')) opts.baseUrl = arg.slice('--base-url='.length);
  }
  if (!opts.baseUrl) {
    opts.baseUrl = `http://127.0.0.1:${opts.port}`;
  }
  return opts;
}

function readPackageVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || '0.8.0';
  } catch {
    return '0.8.0';
  }
}

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry until Vite boots
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`Timed out waiting for Vite dev server at ${url}`);
}

function startDevServer(port) {
  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: ROOT_DIR,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    },
  );
  let stderrTail = '';
  child.stderr?.on('data', (chunk) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-2000);
  });
  return { child, getStderrTail: () => stderrTail };
}

function stopDevServer(server) {
  if (!server?.child?.pid) return;
  const pid = server.child.pid;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
      return;
    }
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      server.child.kill('SIGTERM');
    }
    server.child.stdout?.destroy();
    server.child.stderr?.destroy();
    server.child.unref();
  } catch {
    // ignore cleanup error
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const appVersion = readPackageVersion();
  await mkdir(opts.outputDir, { recursive: true });

  const { chromium, executablePath } = await loadPlaywrightAndBrowser();
  console.log(`[ui-smoke] Chromium: ${executablePath}`);

  const server = opts.skipServer ? null : startDevServer(opts.port);
  const results = [];
  let browser = null;

  try {
    await waitForServer(opts.baseUrl);
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const ctx = { browser, baseUrl: opts.baseUrl, appVersion, outputDir: opts.outputDir, results };
    await runNormalSuite(ctx);
    await runMiniSuite(ctx);
    await runThemeAndLocaleMatrix(ctx);
    await runContentTypesAndCopySuite(ctx);
  } catch (error) {
    if (server) {
      const tail = server.getStderrTail();
      if (tail) console.error(`[ui-smoke] dev server stderr:\n${tail}`);
    }
    throw error;
  } finally {
    if (browser) await browser.close();
    stopDevServer(server);
  }

  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const report = {
    version: appVersion,
    ranAt: new Date().toISOString(),
    baseUrl: opts.baseUrl,
    executablePath,
    summary: { total: results.length, passed, failed },
    results,
  };

  const defaultReportPath = path.join(opts.outputDir, 'report.json');
  await writeFile(defaultReportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  if (opts.reportPath && opts.reportPath !== defaultReportPath) {
    await mkdir(path.dirname(opts.reportPath), { recursive: true });
    await writeFile(opts.reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log(`[ui-smoke] Done: ${passed}/${results.length} passed, ${failed} failed -> ${defaultReportPath}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error('[ui-smoke] Fatal:', error?.message || error);
  process.exit(1);
});
