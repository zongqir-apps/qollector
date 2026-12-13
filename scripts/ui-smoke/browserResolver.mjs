import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function fileExists(targetPath) {
  if (!targetPath) return false;
  try {
    return fs.statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

function findCachedPlaywrightChromium() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : null,
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
  ].filter(Boolean);

  const relativeCandidates = process.platform === 'win32'
    ? [
      ['chrome-win', 'chrome.exe'],
      ['chrome-win64', 'chrome.exe'],
      ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
    ]
    : process.platform === 'darwin'
      ? [
        ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
        ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
        ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
      ]
      : [
        ['chrome-linux64', 'chrome'],
        ['chrome-linux', 'chrome'],
        ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
      ];

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^chromium(_headless_shell)?-\d+/.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => {
          // Prefer full chromium over headless shell, then highest revision number
          const aHeadless = a.includes('headless_shell') ? 1 : 0;
          const bHeadless = b.includes('headless_shell') ? 1 : 0;
          if (aHeadless !== bHeadless) return aHeadless - bHeadless;
          const aNum = Number(a.match(/(\d+)$/)?.[1] || 0);
          const bNum = Number(b.match(/(\d+)$/)?.[1] || 0);
          return bNum - aNum;
        });
    } catch {
      continue;
    }

    for (const dirName of entries) {
      for (const rel of relativeCandidates) {
        const candidate = path.join(root, dirName, ...rel);
        if (fileExists(candidate)) return candidate;
      }
    }
  }

  return null;
}

function findSystemChromium() {
  const candidates = process.platform === 'win32'
    ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ]
    : process.platform === 'darwin'
      ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
      : [
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
      ];

  return candidates.find(fileExists) || null;
}

export async function loadPlaywrightAndBrowser() {
  let pw = null;
  try {
    pw = await import('playwright-core');
  } catch {
    try {
      pw = await import('playwright');
    } catch {
      throw new Error(
        'Missing playwright-core (or playwright). Install with: npm install -D playwright-core',
      );
    }
  }

  const chromium = pw.chromium;
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (envPath) {
    if (!fileExists(envPath)) {
      throw new Error(`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH does not exist: ${envPath}`);
    }
    return { chromium, executablePath: envPath };
  }

  let defaultPath = null;
  try {
    defaultPath = chromium.executablePath();
  } catch {
    defaultPath = null;
  }
  if (fileExists(defaultPath)) {
    return { chromium, executablePath: defaultPath };
  }

  const cachedPath = findCachedPlaywrightChromium();
  if (cachedPath) {
    return { chromium, executablePath: cachedPath };
  }

  const systemPath = findSystemChromium();
  if (systemPath) {
    return { chromium, executablePath: systemPath };
  }

  throw new Error(
    'No Chromium binary found. Run `npx playwright-core install chromium` or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.',
  );
}
