'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const store = require('../src/store');
const { handle } = require('../src/hook');
const { createServer } = require('../src/server');
const { tempHome } = require('./helpers');

function seed(p, stage = 'build') {
  store.updateState((s) => {
    s.tasks.demo = { slug: 'demo', stage, worktree: '/wt/demo', questions: [], updatedAt: store.now() };
  }, p);
}

test('hook logs edits inside a task worktree, with a relative path', () => {
  const p = tempHome();
  seed(p);
  const e = handle({ tool_name: 'Edit', tool_input: { file_path: '/wt/demo/src/a.js' }, cwd: '/elsewhere' }, p);
  assert.strictEqual(e.slug, 'demo');
  assert.strictEqual(e.message, 'Edit src/a.js');
});

test('hook matches shell commands that name the worktree, and shortens the path', () => {
  const p = tempHome();
  seed(p);
  const e = handle({ tool_name: 'Bash', tool_input: { command: 'cd /wt/demo && npm test' }, cwd: '/x' }, p);
  assert.strictEqual(e.message, '$ cd . && npm test');
});

test('hook ignores unrelated paths, look-alike prefixes, ended tasks and warden calls', () => {
  const p = tempHome();
  seed(p);
  assert.strictEqual(handle({ tool_name: 'Edit', tool_input: { file_path: '/wt/demo-other/a.js' }, cwd: '/x' }, p), null);
  assert.strictEqual(handle({ tool_name: 'Bash', tool_input: { command: 'warden event demo "x"' }, cwd: '/wt/demo' }, p), null);
  seed(p, 'done');
  assert.strictEqual(handle({ tool_name: 'Edit', tool_input: { file_path: '/wt/demo/a.js' }, cwd: '/x' }, p), null);
});

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
}

function get(port, path) {
  return new Promise((resolve) => http.get({ host: '127.0.0.1', port, path }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  }));
}

test('server rejects requests without the token', async () => {
  const p = tempHome();
  const server = createServer({ p, token: 'secret' });
  const port = await listen(server);
  try {
    assert.strictEqual((await get(port, '/')).status, 403);
    assert.strictEqual((await get(port, '/events')).status, 403);
    assert.strictEqual((await get(port, '/health')).status, 200);
    assert.strictEqual((await get(port, '/?t=secret')).status, 200);
  } finally {
    server.close();
  }
});

test('server pushes a snapshot, then new events and state changes, as they land', async () => {
  const p = tempHome();
  seed(p);
  const server = createServer({ p, token: 'k' });
  const port = await listen(server);
  const received = [];
  let req;
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out; got ${received.map((r) => r.type)}`)), 5000);
    req = http.get({ host: '127.0.0.1', port, path: '/events?t=k' }, (res) => {
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const type = (block.match(/^event: (.+)$/m) || [])[1];
          const data = (block.match(/^data: (.+)$/m) || [])[1];
          if (!type) continue;
          received.push({ type, data: JSON.parse(data) });
          if (type === 'snapshot') {
            store.appendEvent({ slug: 'demo', kind: 'note', message: 'live one' }, p);
            store.updateState((s) => { s.tasks.demo.stage = 'review'; }, p);
          }
          const gotEvent = received.some((r) => r.type === 'event' && r.data.message === 'live one');
          const gotState = received.some((r) => r.type === 'state' && r.data.tasks.demo.stage === 'review');
          if (gotEvent && gotState) { clearTimeout(timer); resolve(); }
        }
      });
    });
  });
  const started = Date.now();
  try {
    await done;
    assert.ok(Date.now() - started < 2500, 'updates should arrive within the safety-poll window');
  } finally {
    req.destroy();
    server.close();
  }
});
