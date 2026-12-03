'use strict';
// Policy = the rules for one repo, as data. The shipped default lives in
// policy/default.json; a repo can override any key with
// <home>/repos/<repoKey>/policy.json (kept outside the target repo so Warden
// never adds files to it). `setup` and `checks` are detected from the repo
// when the policy leaves them null.

const fs = require('fs');
const path = require('path');
const { paths, readJson, repoKey } = require('./store');

const DEFAULT_POLICY = path.join(__dirname, '..', 'policy', 'default.json');

function policyFile(repoRoot, p = paths()) {
  return path.join(p.repos, repoKey(repoRoot), 'policy.json');
}

function loadPolicy(repoRoot, p = paths()) {
  const base = readJson(DEFAULT_POLICY, {});
  const override = readJson(policyFile(repoRoot, p), {});
  const merged = { ...base, ...override, autonomy: { ...base.autonomy, ...override.autonomy } };
  merged.setup = merged.setup ?? detectSetup(repoRoot);
  merged.checks = merged.checks ?? detectChecks(repoRoot);
  return merged;
}

const NPM_DEFAULT_TEST = 'echo "Error: no test specified"';

function packageManager(dir) {
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return { run: 'pnpm run', install: 'pnpm install --frozen-lockfile' };
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return { run: 'yarn', install: 'yarn install --frozen-lockfile' };
  if (fs.existsSync(path.join(dir, 'package-lock.json'))) return { run: 'npm run', install: 'npm ci' };
  // No lockfile: a plain `npm install` would write one into the worktree and
  // leave it dirty, which the gate (correctly) refuses to pass.
  return { run: 'npm run', install: 'npm install --no-package-lock' };
}

function hasDependencies(pkg) {
  return ['dependencies', 'devDependencies', 'optionalDependencies']
    .some((k) => pkg[k] && Object.keys(pkg[k]).length > 0);
}

// Commands that make a fresh worktree runnable. Only run when their marker is
// missing, so a repeat gate stays fast.
function detectSetup(dir) {
  const steps = [];
  const pkgPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgPath) && hasDependencies(readJson(pkgPath, {}))) {
    steps.push({ name: 'install', run: packageManager(dir).install, unless: 'node_modules' });
  }
  return steps;
}

// The commands that decide "done". Order matters: cheapest first, so a type
// error fails fast before a long test run.
function detectChecks(dir) {
  const checks = [];
  const pkgPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const scripts = readJson(pkgPath, {}).scripts || {};
    const pm = packageManager(dir);
    for (const name of ['typecheck', 'lint', 'test']) {
      if (scripts[name] && !scripts[name].startsWith(NPM_DEFAULT_TEST)) checks.push({ name, run: `${pm.run} ${name}` });
    }
  }
  const python = ['pyproject.toml', 'pytest.ini', 'setup.cfg'].some((f) => fs.existsSync(path.join(dir, f)));
  if (python && fs.existsSync(path.join(dir, 'tests'))) checks.push({ name: 'pytest', run: 'pytest -q' });
  if (fs.existsSync(path.join(dir, 'go.mod'))) checks.push({ name: 'go-test', run: 'go test ./...' });
  return checks;
}

module.exports = { loadPolicy, policyFile, detectChecks, detectSetup };
