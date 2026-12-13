'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawn } = require('child_process');
const store = require('../src/store');
const { tempHome } = require('./helpers');

test('updateState survives many concurrent writers without losing an update', async () => {
  const p = tempHome();
  const WRITERS = 12;
  const script = `
    const store = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'store.js'))});
    const p = store.paths(process.argv[1]);
    for (let i = 0; i < 10; i++) store.updateState((s) => { s.count = (s.count || 0) + 1; }, p);
  `;
  await Promise.all(Array.from({ length: WRITERS }, () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script, p.home], { stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`writer exited ${code}`))));
  })));
  assert.strictEqual(store.readState(p).count, WRITERS * 10);
});

test('a stale lock left by a dead process is taken over', () => {
  const p = tempHome();
  const fs = require('fs');
  fs.mkdirSync(p.lock);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(p.lock, old, old);
  store.updateState((s) => { s.ok = true; }, p);
  assert.strictEqual(store.readState(p).ok, true);
});

test('events append and read back in order, newest last', () => {
  const p = tempHome();
  store.appendEvent({ slug: 'a', message: 'one' }, p);
  store.appendEvent({ slug: 'a', message: 'two' }, p);
  const events = store.readEvents(p);
  assert.deepStrictEqual(events.map((e) => e.message), ['one', 'two']);
  assert.ok(events[0].at);
});

test('repoKey differs for same-named repos at different paths', () => {
  assert.notStrictEqual(store.repoKey('/a/app'), store.repoKey('/b/app'));
  assert.match(store.repoKey('/a/app'), /^app-[0-9a-f]{8}$/);
});
