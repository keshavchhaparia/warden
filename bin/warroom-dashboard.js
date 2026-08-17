#!/usr/bin/env node
// Zero-dependency CLI: render a status.json into a dashboard.html.
//
// Usage:
//   warroom-dashboard <status.json> <out.html>
//
// The swarm skill runs this on every poll tick after writing the latest
// status.json, then publishes the resulting HTML via the Artifact tool.
// Rendering is owned here (src/render.js), not improvised inline by the
// agent running the skill, so the dashboard's look is consistent across
// every run and every future edit happens in one place.
'use strict';

const fs = require('fs');
const path = require('path');
const { renderDashboard } = require('../src/render');

function main(argv) {
  const [statusPath, outPath] = argv;
  if (!statusPath || !outPath) {
    process.stderr.write('usage: warroom-dashboard <status.json> <out.html>\n');
    process.exit(2);
  }
  const resolvedStatus = path.resolve(statusPath);
  const resolvedOut = path.resolve(outPath);

  let status;
  try {
    status = JSON.parse(fs.readFileSync(resolvedStatus, 'utf8'));
  } catch (err) {
    process.stderr.write(`could not read/parse ${resolvedStatus}: ${err.message}\n`);
    process.exit(1);
  }

  const html = renderDashboard(status);
  fs.writeFileSync(resolvedOut, html);
  process.stdout.write(`wrote ${resolvedOut}\n`);
}

main(process.argv.slice(2));
