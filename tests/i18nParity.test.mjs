import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const LOCALES_DIR = path.join(ROOT_DIR, 'src', 'i18n', 'locales');
const SRC_DIR = path.join(ROOT_DIR, 'src');

function flattenLocale(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenLocale(v, key, out);
    } else {
      out[key] = v;
    }
  }
  return out;
}

function walkFiles(dir, extensions) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, extensions));
    } else if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

test('zh-CN.json and en-US.json have 100% recursive key parity and non-empty strings', () => {
  const zh = flattenLocale(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'zh-CN.json'), 'utf8')));
  const en = flattenLocale(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'en-US.json'), 'utf8')));

  const zhKeys = new Set(Object.keys(zh));
  const enKeys = new Set(Object.keys(en));

  const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k));
  const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k));

  assert.deepEqual(missingInEn, [], `Keys missing in en-US.json: ${missingInEn.join(', ')}`);
  assert.deepEqual(missingInZh, [], `Keys missing in zh-CN.json: ${missingInZh.join(', ')}`);

  for (const [key, val] of Object.entries(zh)) {
    assert.equal(typeof val, 'string', `zh-CN.${key} must be a string`);
    assert.ok(val.trim().length > 0, `zh-CN.${key} must not be empty`);
  }
  for (const [key, val] of Object.entries(en)) {
    assert.equal(typeof val, 'string', `en-US.${key} must be a string`);
    assert.ok(val.trim().length > 0, `en-US.${key} must not be empty`);
  }
});

test('every static t("...") key referenced in src/ exists in both zh-CN and en-US locales', () => {
  const zh = flattenLocale(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'zh-CN.json'), 'utf8')));
  const en = flattenLocale(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'en-US.json'), 'utf8')));

  const callRegex = /(?<![A-Za-z0-9_$.])t\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g;
  const missing = [];

  for (const file of walkFiles(SRC_DIR, ['.js', '.jsx', '.ts', '.tsx'])) {
    const content = fs.readFileSync(file, 'utf8');
    let match;
    while ((match = callRegex.exec(content)) !== null) {
      const key = match[1];
      if (!(key in zh) || !(key in en)) {
        missing.push(`${path.relative(ROOT_DIR, file)}: ${key}`);
      }
    }
  }

  assert.deepEqual(missing, [], `Missing locale keys referenced in source:\n${missing.join('\n')}`);
});

test('src/ contains zero U+FFFD replacement characters or mojibake CSS banners', () => {
  const mojibakeRegex = /[\uFFFD]|\/\*[^\n]*[椋牸爮巻鎬鏉锛銆锟][^\n]*\*\//;
  const offenders = [];

  for (const file of walkFiles(SRC_DIR, ['.js', '.jsx', '.css', '.json'])) {
    const content = fs.readFileSync(file, 'utf8');
    if (mojibakeRegex.test(content)) {
      offenders.push(path.relative(ROOT_DIR, file));
    }
  }

  assert.deepEqual(offenders, [], `Mojibake detected in files: ${offenders.join(', ')}`);
});
