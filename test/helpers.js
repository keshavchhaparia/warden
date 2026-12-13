'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const store = require('../src/store');

function tmpdir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function tempHome() {
  return store.paths(tmpdir('warden-home-'));
}

// A real git repo with one commit and a package.json whose `test` script is
// controlled by the caller, so the gate can be made to pass or fail.
function tempRepo({ testScript = 'node -e "process.exit(0)"' } = {}) {
  const dir = tmpdir('warden-repo-');
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', scripts: { test: testScript } }, null, 2));
  // An existing node_modules keeps the detected `npm install` setup step from running.
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return { dir, git };
}

module.exports = { tmpdir, tempHome, tempRepo };
