const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'app/app.json'), 'utf8')).expo;
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'app/package.json'), 'utf8'));
const eas = JSON.parse(fs.readFileSync(path.join(root, 'app/eas.json'), 'utf8'));

test('native candidate has consistent version and a real entry file', () => {
  assert.equal(config.version, pkg.version);
  assert.match(config.ios.bundleIdentifier, /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/i);
  assert.match(config.ios.buildNumber, /^\d+$/);
  assert.ok(fs.existsSync(path.join(root, 'app', pkg.main)));
});
test('preview profile is standalone internal distribution, not development-client-only', () => {
  assert.equal(eas.build.preview.distribution, 'internal');
  assert.notEqual(eas.build.preview.developmentClient, true);
  assert.notEqual(eas.build.preview.ios?.simulator, true);
  assert.equal(eas.build.preview.android.buildType, 'apk');
});
test('no unnecessary remote push or Android exact alarm privilege configured', () => {
  const notifications = config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-notifications');
  assert.equal(notifications[1].enableRemoteNotifications, false);
  assert.ok(config.android.blockedPermissions.includes('android.permission.SCHEDULE_EXACT_ALARM'));
  assert.ok(config.android.blockedPermissions.includes('android.permission.USE_EXACT_ALARM'));
});
test('launcher keeps login and temporary state ignored and offers noninteractive preflight', () => {
  const script = fs.readFileSync(path.join(root, 'test-on-iphone.cmd'), 'utf8');
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.ok(ignore.split(/\r?\n/).includes('.cache/'));
  assert.ok(ignore.includes('credentials.json'));
  assert.ok(script.includes('"--check"'));
  assert.ok(script.includes('start --go --lan'));
  assert.ok(script.includes('%~dp0.cache\\expo-home'));
  assert.ok(script.includes('%~dp0.cache\\tmp'));
});
