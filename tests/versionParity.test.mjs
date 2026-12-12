import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function majorMinor(version) {
  const parts = String(version || '').split('.');
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : '';
}

function readCargoLockVersion(lockText, crateName) {
  const escaped = crateName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = lockText.match(new RegExp(`name = "${escaped}"\\r?\\nversion = "([^"]+)"`));
  return match ? match[1] : null;
}

test('package.json, tauri.conf.json, Cargo.toml, and release-notes.json share identical version', () => {
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const tauriVersion = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'),
  ).version;
  const cargoToml = fs.readFileSync(path.join(ROOT, 'src-tauri', 'Cargo.toml'), 'utf8');
  const cargoMatch = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
  const cargoVersion = cargoMatch ? cargoMatch[1] : '';
  const notes = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'data', 'release-notes.json'), 'utf8'),
  );
  const topNoteVersion = notes.releases?.[0]?.version || '';

  assert.equal(tauriVersion, pkgVersion, 'tauri.conf.json version must match package.json');
  assert.equal(cargoVersion, pkgVersion, 'Cargo.toml version must match package.json');
  assert.equal(topNoteVersion, pkgVersion, 'top release-notes.json entry must match package.json');
});

test('Tauri npm package minor versions match Cargo.lock crate minor versions', () => {
  const pkgLock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const cargoLock = fs.readFileSync(path.join(ROOT, 'src-tauri', 'Cargo.lock'), 'utf8');

  const pairs = [
    ['@tauri-apps/api', 'tauri'],
    ['@tauri-apps/plugin-process', 'tauri-plugin-process'],
    ['@tauri-apps/plugin-updater', 'tauri-plugin-updater'],
  ];

  for (const [npmPkg, rustCrate] of pairs) {
    const npmVer = pkgLock.packages?.[`node_modules/${npmPkg}`]?.version;
    const rustVer = readCargoLockVersion(cargoLock, rustCrate);
    assert.ok(npmVer, `Missing ${npmPkg} in package-lock.json`);
    assert.ok(rustVer, `Missing ${rustCrate} in Cargo.lock`);
    assert.equal(
      majorMinor(npmVer),
      majorMinor(rustVer),
      `Tauri minor mismatch: ${npmPkg}@${npmVer} vs ${rustCrate}@${rustVer}`,
    );
  }
});
