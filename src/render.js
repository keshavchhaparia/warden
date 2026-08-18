// Zero-dependency renderer: status data -> dashboard.html string.
// Kept deliberately dependency-free (just string templating) so it can be
// required directly or run via the bin/warden-dashboard.js CLI without an
// install step.
//
// Two shapes in, one page out:
//   - a single task object (see README.md "status.json shape") -> that
//     task's board, standalone.
//   - { tasks: [task, task, ...] } -> ALL active tasks stacked on one page,
//     one URL, so there's always exactly one place to check "what's Warden
//     doing right now" regardless of how many tasks are running.
'use strict';

const IDENTITY = {
  mara:   { label: 'Mara',   role: 'Architect · chair',              hex: '#3B6FE0' },
  rex:    { label: 'Rex',    role: 'Scaling & robustness',           hex: '#2F9E58' },
  ivy:    { label: 'Ivy',    role: 'Adversarial · risk',             hex: '#C23B8A' },
  silo:   { label: 'Silo',   role: 'Deployment',                     hex: '#1F8A87' },
  deacon: { label: 'Deacon', role: 'Backend implementer',            hex: '#1592B0' },
  wren:   { label: 'Wren',   role: 'Frontend implementer',           hex: '#7B4FE0' },
  quinn:  { label: 'Quinn',  role: 'Test writer',                    hex: '#B08900' },
  victor: { label: 'Victor', role: 'Backend quality',                hex: '#D64545' },
  nora:   { label: 'Nora',   role: 'Frontend quality',               hex: '#D97A26' },
  cipher: { label: 'Cipher', role: 'Security (independent model)',   hex: '#5A5F6E' },
  quill:  { label: 'Quill',  role: 'Final report',                   hex: '#4B3F72' },
};

const STATUS_LABEL = {
  thinking: 'thinking',
  posted: 'posted position',
  waiting: 'waiting on you',
  done: 'done',
};

const STAGE_LABEL = { council: 'COUNCIL', merge: 'MERGE', build: 'BUILD', test: 'TEST', review: 'REVIEW', done: 'DONE', stopped: 'STOPPED' };

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function titleCase(s) {
  return String(s).charAt(0).toUpperCase() + String(s).slice(1);
}

function formatTokens(n) {
  if (!n && n !== 0) return null;
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k';
  return String(n);
}

function renderLane(lane) {
  const ident = IDENTITY[lane.id] || { label: titleCase(lane.id), role: '', hex: '#888' };
  const status = lane.status || 'thinking';
  const tokStr = formatTokens(lane.tokens);
  const tokenBadge = tokStr ? `<span class="tok-badge" title="tokens seen in this window's last captured turn — a snapshot, not a precise running total">↓${tokStr}</span>` : '';
  return `
    <li class="lane" style="--dot:${ident.hex}">
      <span class="lane-dot" aria-hidden="true"></span>
      <div class="lane-main">
        <div class="lane-head">
          <span class="lane-name">${esc(ident.label)}</span>
          <span class="lane-role">${esc(ident.role)}</span>
          ${tokenBadge}
          <span class="pill pill-${status}">${esc(STATUS_LABEL[status] || status)}</span>
        </div>
        <p class="lane-excerpt">${esc(lane.excerpt)}</p>
      </div>
    </li>`;
}

function renderQuestion(q) {
  const tags = (q.from || []).map((t) => `<span class="qtag">${esc(t)}</span>`).join(' ');
  let body;
  let cls;
  if (q.answered) {
    body = `<p class="qtext">${esc(q.text)}</p><p class="qanswer">&rarr; ${esc(q.answer || '')}</p>`;
    cls = 'q answered';
  } else {
    body = `<p class="qtext">${esc(q.text)}</p><p class="qpending">awaiting your answer</p>`;
    cls = 'q pending';
  }
  return `<li class="${cls}">${tags}${body}</li>`;
}

/** One task's board: header + lanes + question thread. No <title>/<style>/outer wrapper — composed by renderPage(). */
function renderTaskBoard(status) {
  const data = status || {};
  const slug = data.slug || 'task';
  const task = data.task || '';
  const stage = data.stage || 'council';
  const branch = data.branch || `warden/${slug}`;
  const lanes = data.lanes || [];
  const questions = data.questions || [];

  const stageLabel = STAGE_LABEL[stage] || String(stage).toUpperCase();
  const lanesHtml = lanes.length
    ? lanes.map(renderLane).join('\n')
    : '<li class="lane-empty">no windows open yet</li>';

  let qSection = '';
  if (questions.length) {
    const qHtml = questions.map(renderQuestion).join('\n');
    qSection = `
    <section class="console">
      <h2>Council thread</h2>
      <ul class="qlist">${qHtml}</ul>
    </section>`;
  }

  return `
  <section class="task-board" id="task-${esc(slug)}">
    <header>
      <h1>${esc(task) || 'Untitled task'}</h1>
      <span class="stage-pill${stage === 'stopped' ? ' stage-pill-stopped' : ''}">${stageLabel}</span>
      <span class="branch-chip">${esc(branch)}</span>
    </header>
    <ul class="lanes">${lanesHtml}
    </ul>${qSection}
  </section>`;
}

const STYLE = `
<style>
  :root {
    --bg: #F6F7F9; --surface: #FFFFFF; --border: #E2E5EA;
    --text: #1B222C; --text-muted: #5B6472;
    --accent: #3B6FE0; --accent-soft: #E8EEFD;
    --ok: #2F9E58; --ok-soft: #E6F5EA;
    --warn: #B0790A; --warn-soft: #FBF0DC;
    --wait: #C2453B; --wait-soft: #FBE6E4;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, "Segoe UI", system-ui, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0D1117; --surface: #151B23; --border: #232B36;
      --text: #E6EAF0; --text-muted: #8B95A5;
      --accent: #5B8DFF; --accent-soft: #1B2740;
      --ok: #45C777; --ok-soft: #143223;
      --warn: #E0A93A; --warn-soft: #3A2E10;
      --wait: #E2685C; --wait-soft: #3A1D1A;
    }
  }
  :root[data-theme="dark"] {
    --bg: #0D1117; --surface: #151B23; --border: #232B36;
    --text: #E6EAF0; --text-muted: #8B95A5;
    --accent: #5B8DFF; --accent-soft: #1B2740;
    --ok: #45C777; --ok-soft: #143223;
    --warn: #E0A93A; --warn-soft: #3A2E10;
    --wait: #E2685C; --wait-soft: #3A1D1A;
  }
  * { box-sizing: border-box; }
  body {
    background: var(--bg); color: var(--text); font-family: var(--sans);
    margin: 0; padding: 2rem 1.25rem 4rem; min-height: 100vh;
  }
  .page { max-width: 720px; margin: 0 auto; }
  .page-head {
    display: flex; align-items: baseline; justify-content: space-between;
    gap: 1rem; margin-bottom: 1.25rem; flex-wrap: wrap;
  }
  .page-head h0 {
    font-size: 1.3rem; font-weight: 700; margin: 0; display: block;
  }
  .updated { font: 0.72rem var(--mono); color: var(--text-muted); }
  .task-board { margin-bottom: 1.75rem; }
  .task-board + .task-board { padding-top: 1.75rem; border-top: 1px dashed var(--border); }
  header {
    background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
    padding: 1.1rem 1.25rem; margin-bottom: 1.25rem;
    display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center;
  }
  .stage-pill {
    font: 700 0.72rem var(--mono); letter-spacing: 0.08em;
    background: var(--accent-soft); color: var(--accent);
    padding: 0.3rem 0.6rem; border-radius: 5px;
  }
  h1 { font-size: 1.05rem; margin: 0; font-weight: 650; text-wrap: balance; flex: 1 1 260px; }
  .branch-chip {
    font: 0.78rem var(--mono); color: var(--text-muted);
    border: 1px solid var(--border); border-radius: 5px; padding: 0.25rem 0.55rem;
  }
  .tok-badge {
    font: 600 0.68rem var(--mono); color: var(--text-muted);
    background: var(--border); padding: 0.1rem 0.4rem; border-radius: 99px;
    cursor: help;
  }
  .tok-total {
    font: 0.72rem var(--mono); color: var(--text-muted);
  }
  ul.lanes { list-style: none; margin: 0 0 1.25rem; padding: 0; display: flex; flex-direction: column; gap: 0.6rem; }
  .lane {
    display: flex; gap: 0.85rem; background: var(--surface); border: 1px solid var(--border);
    border-radius: 10px; padding: 0.85rem 1rem;
  }
  .lane-dot {
    width: 10px; height: 10px; border-radius: 50%; background: var(--dot);
    margin-top: 0.35rem; flex-shrink: 0;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--dot) 18%, transparent);
  }
  .lane-main { flex: 1; min-width: 0; }
  .lane-head { display: flex; align-items: baseline; gap: 0.55rem; flex-wrap: wrap; }
  .lane-name { font-weight: 650; font-size: 0.92rem; }
  .lane-role { font-size: 0.76rem; color: var(--text-muted); }
  .pill { margin-left: auto; font: 600 0.68rem var(--mono); letter-spacing: 0.03em; padding: 0.2rem 0.5rem; border-radius: 99px; }
  .pill-thinking { background: var(--warn-soft); color: var(--warn); }
  .pill-posted { background: var(--accent-soft); color: var(--accent); }
  .pill-waiting { background: var(--wait-soft); color: var(--wait); }
  .pill-done { background: var(--ok-soft); color: var(--ok); }
  .stage-pill-stopped { background: var(--wait-soft); color: var(--wait); }
  .lane-excerpt {
    margin: 0.35rem 0 0; font: 0.82rem/1.45 var(--mono); color: var(--text-muted);
    overflow-wrap: anywhere;
  }
  .lane-empty { color: var(--text-muted); font-size: 0.85rem; list-style: none; padding: 0.5rem 0; }
  .console { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1rem 1.25rem 1.25rem; }
  .console h2 { font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-muted); margin: 0 0 0.75rem; }
  ul.qlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.9rem; }
  .q { border-left: 2px solid var(--border); padding-left: 0.75rem; }
  .q.pending { border-left-color: var(--wait); }
  .q.answered { border-left-color: var(--ok); }
  .qtag { font: 600 0.65rem var(--mono); color: var(--text-muted); margin-right: 0.4rem; }
  .qtext { margin: 0.15rem 0; font-size: 0.88rem; }
  .qanswer { margin: 0.2rem 0 0; font-size: 0.85rem; color: var(--ok); }
  .qpending { margin: 0.2rem 0 0; font-size: 0.8rem; color: var(--wait); font-style: italic; }
  .empty-state { color: var(--text-muted); font-size: 0.9rem; padding: 2rem 0; text-align: center; }
</style>`;

const SCRIPT = `
<script>
  var start = Date.now();
  setInterval(function() {
    var s = Math.round((Date.now() - start) / 1000);
    var el = document.getElementById('updated');
    if (el) el.textContent = 'last updated ' + s + 's ago';
  }, 1000);
  setTimeout(function() { location.reload(); }, 25000);
</script>`;

/** @param {object|{tasks:object[]}} input - a single task's status, or {tasks:[...]} for all active tasks on one page */
function renderDashboard(input) {
  const data = input || {};
  const tasks = Array.isArray(data.tasks) ? data.tasks : [data];
  const title = tasks.length === 1 ? `Warden — ${esc(tasks[0].slug || 'task')}` : `Warden — ${tasks.length} active tasks`;
  const grandTotal = tasks.reduce((sum, t) => sum + (t.lanes || []).reduce((s, l) => s + (l.tokens || 0), 0), 0);
  const tokTotalStr = formatTokens(grandTotal);
  const totalBadge = tokTotalStr
    ? `<p class="tok-total" title="sum of each active window's last-seen turn token count — a rough live signal, not a precise session total">~${tokTotalStr} tokens (last-seen, across all windows)</p>`
    : '';
  const heading = tasks.length === 1 ? '' : `
  <div class="page-head">
    <h0>Warden — active tasks</h0>
    <span class="updated" id="updated">last updated just now</span>
  </div>`;
  const singleUpdated = tasks.length === 1 ? `<span class="updated" id="updated">last updated just now</span>` : '';
  const body = tasks.length
    ? tasks.map(renderTaskBoard).join('\n')
    : '<p class="empty-state">No active Warden tasks right now.</p>';

  return `<title>${title}</title>${STYLE}
<div class="page">${heading}${singleUpdated}
  ${totalBadge}
  ${body}
</div>${SCRIPT}
`;
}

module.exports = { renderDashboard, renderTaskBoard, IDENTITY, STATUS_LABEL };
