// Thin web mock host for the compiled production Geju React UI (ui/).
// Implements window.webkit.messageHandlers.geju.postMessage + window.gejuReceive
// with zero changes to prod ui/, plus Ghostty terminal overlay, completion rings,
// studio pets, tooltips, native modal equivalents, and parent-page postMessage sync.
(() => {
  const GENERATION = 'website-prod-embed-1';
  const EPOCH = 'demo-epoch-1';
  const EMBED_VIEW = new URLSearchParams(location.search).get('view') || '';
  const NOW = Date.now();
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  window.gejuDocument = GENERATION;

  const PALETTE = [
    { key: 'sunset', name: 'Sunset', start: '#ffcd67', end: '#ff546e' },
    { key: 'lagoon', name: 'Lagoon', start: '#43f0d0', end: '#5484ff' },
    { key: 'nightfall', name: 'Nightfall', start: '#9878ff', end: '#fe79c7' },
    { key: 'citrus', name: 'Citrus', start: '#e0f97a', end: '#53df9e' },
    { key: 'white', name: 'White', start: '#f3f1eb', end: '#f3f1eb' },
    { key: 'blue', name: 'Blue', start: '#599fff', end: '#599fff' },
    { key: 'turquoise', name: 'Turquoise', start: '#46e5d1', end: '#46e5d1' },
    { key: 'lime', name: 'Lime', start: '#c8f16f', end: '#c8f16f' },
    { key: 'apricot', name: 'Apricot', start: '#ffb362', end: '#ffb362' },
    { key: 'coral', name: 'Coral', start: '#ff706c', end: '#ff706c' },
    { key: 'pink', name: 'Pink', start: '#ff80ba', end: '#ff80ba' },
    { key: 'lavender', name: 'Lavender', start: '#b39bff', end: '#b39bff' },
  ];

  const escapeHtml = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const mkTurn = (i, minsAgo, durMin, prompt, answer, action, opts = {}) => ({
    i,
    p: prompt,
    at: NOW - minsAgo * MIN,
    dur: durMin == null ? undefined : durMin * MIN,
    tools: opts.tools ?? 3,
    edited: opts.edited ?? true,
    err: opts.err ?? false,
    run: opts.run ?? false,
    // Extra host-only fields for rendering fake Ghostty terminal output
    _answer: answer,
    _action: action,
    _ask: opts.ask || null,
  });

  // Build hierarchical ChiefMem binary-pyramid MemoryView for any workspace
  function buildMemoryView(workspaceId, leafTexts, summariesMap = {}, opts = {}) {
    const query = (opts.query || '').trim();
    const focusKey = opts.focus || null;
    const pinnedSet = opts.pinned || new Set();
    const redactedSet = opts.redacted || new Set();
    const revision = opts.revision || 1;

    const leaves = leafTexts.map((text, seq) => {
      const redacted = redactedSet.has(seq);
      return {
        seq,
        text: redacted ? '' : text,
        tickets: seq % 5 === 0 ? ['DAY-14'] : [],
        surfaces: [seq % 2 === 0 ? 'Week boundaries' : 'Export'],
        agents: [seq % 3 === 0 ? 'codex' : seq % 3 === 1 ? 'agy' : 'claude'],
        tainted: false,
        redacted,
        revision,
        updatedAt: NOW - (leafTexts.length - seq) * 19 * MIN,
      };
    });

    const nodeMap = new Map();
    const makeNode = (level, lo, hi, summary, subLeaves) => {
      const key = `${level}:${lo}`;
      const keyRange = `${lo}:${hi - lo + 1}`;
      const firstAt = subLeaves[0]?.updatedAt || NOW - 4 * HOUR;
      const lastAt = subLeaves[subLeaves.length - 1]?.updatedAt || NOW - 5 * MIN;
      const redactedCount = subLeaves.filter((l) => l.redacted).length;
      const surfaces = Array.from(new Set(subLeaves.flatMap((l) => l.surfaces)));
      const agents = Array.from(new Set(subLeaves.flatMap((l) => l.agents)));
      const tickets = Array.from(new Set(subLeaves.flatMap((l) => l.tickets)));
      const node = {
        level,
        lo,
        hi,
        summary: summariesMap[keyRange] || summary,
        tickets,
        surfaces,
        agents,
        tainted: false,
        redactedCount,
        leafCount: subLeaves.length,
        pinned: pinnedSet.has(key),
        enriched: level > 0,
        subtreeRev: revision,
        revision,
        updatedAt: lastAt,
        firstAt,
        lastAt,
      };
      nodeMap.set(key, node);
      return node;
    };

    // Level 0 nodes
    for (const l of leaves) {
      makeNode(0, l.seq, l.seq, l.redacted ? '[ablated]' : l.text, [l]);
    }

    // Power-of-two binary rollup levels
    const n = leaves.length;
    const maxLevel = n > 1 ? Math.floor(Math.log2(n)) : 0;
    for (let level = 1; level <= maxLevel; level++) {
      const step = 1 << level;
      for (let lo = 0; lo + step <= n; lo += step) {
        const hi = lo + step - 1;
        const slice = leaves.slice(lo, hi + 1);
        const autoSummary = slice
          .filter((l) => !l.redacted)
          .slice(-2)
          .map((l) => l.text)
          .join(' ');
        makeNode(level, lo, hi, autoSummary || '[ablated]', slice);
      }
    }

    // Maximal binary roots covering [0, n)
    const roots = [];
    let cursor = 0;
    while (cursor < n) {
      let step = 1;
      while (cursor + step * 2 <= n && cursor % (step * 2) === 0) step *= 2;
      const lvl = Math.round(Math.log2(step));
      const rootNode = nodeMap.get(`${lvl}:${cursor}`);
      if (rootNode) roots.push(rootNode);
      cursor += step;
    }

    // Wake frontier: oldest compressed + recent raw leaves fitting the budget
    const wake = [];
    if (n >= 16) {
      for (const k of ['3:0', '2:8', '1:12', '0:14', '0:15']) {
        if (nodeMap.has(k)) wake.push(nodeMap.get(k));
      }
    } else if (n >= 8) {
      for (const k of ['2:0', '1:4', '0:6', '0:7']) {
        if (nodeMap.has(k)) wake.push(nodeMap.get(k));
      }
    } else {
      for (const r of roots) wake.push(r);
    }
    // Include any extra pinned nodes in wake
    for (const pk of pinnedSet) {
      const pn = nodeMap.get(pk);
      if (pn && !wake.some((w) => w.level === pn.level && w.lo === pn.lo)) wake.unshift(pn);
    }

    const wakeChars = wake.reduce((acc, w) => acc + (w.summary || '').length, 0);
    const budgetChars = 2400;

    let focus = null;
    if (focusKey && nodeMap.has(focusKey)) {
      const node = nodeMap.get(focusKey);
      const children = [];
      if (node.level > 0) {
        const half = 1 << (node.level - 1);
        const left = nodeMap.get(`${node.level - 1}:${node.lo}`);
        const right = nodeMap.get(`${node.level - 1}:${node.lo + half}`);
        if (left) children.push(left);
        if (right) children.push(right);
      }
      const focusLeaves = leaves.slice(node.lo, node.hi + 1);
      focus = { node, children, leaves: focusLeaves };
    }

    const matches = [];
    if (query) {
      const ql = query.toLowerCase();
      for (const node of nodeMap.values()) {
        if ((node.summary || '').toLowerCase().includes(ql)) {
          matches.push({ node, rank: node.level === 0 ? 1 : 0.7 });
        }
      }
      matches.sort((a, b) => b.rank - a.rank || b.node.lo - a.node.lo);
    }

    return {
      workspace: workspaceId,
      revision,
      leafCount: leaves.length,
      liveCount: leaves.filter((l) => !l.redacted).length,
      redactedCount: leaves.filter((l) => l.redacted).length,
      nodeCount: nodeMap.size,
      wakeChars,
      budgetChars,
      wake,
      roots,
      nodes: Array.from(nodeMap.values()),
      recent: leaves.slice(-16).reverse(),
      focus,
      matches: matches.slice(0, 12),
      disclosed: [],
    };
  }

  // Initial rich sample data (matches Daybook / Atlas Docs / Cloud sync / Launch site)
  const daybookMemoryNotes = [
    'The system locale sets the first weekday unless the user overrides it.',
    'Calendar settings are shared by the month and agenda views.',
    'Do not calculate local dates by slicing a UTC timestamp.',
    'Store all-day events separately from timed reminders.',
    'Use one grid for the header and the visible dates.',
    'Include the last week of December in regression tests.',
    'The preview runs on port 5180.',
    'The light and dark themes share the same spacing tokens.',
    'Keep the active date blue when the calendar is in dark mode.',
    'The brighter weekend label is only for selected dates.',
    'Sunday and Monday snapshots were approved.',
    'The agenda now fits the 320px layout.',
    'Calendar exports pass the Tokyo and London fixtures.',
    'The App Store release notes are ready for review.',
    'All 24 calendar tests passed with the shared week header.',
    'Check the Pacific daylight saving change before shipping.',
  ];
  const daybookSummaries = {
    '0:16': 'Daybook uses local dates and a shared week header. Review the release notes and finish the Pacific export check.',
    '0:8': 'Keep week starts consistent across views, preserve local dates on export, and test the year boundary.',
    '0:4': 'Follow the selected locale and keep all-day dates independent of UTC.',
    '4:4': 'Use one grid for headers and dates. Test the year boundary and both themes.',
    '8:8': 'Calendar layout and colors passed. Review the release notes and check daylight saving time.',
    '8:4': 'The weekend contrast fix and both week starts are approved at narrow widths.',
    '8:2': 'Keep the blue selection and brighten weekend labels only on selected dates.',
    '12:4': 'London and Tokyo exports pass. The Pacific fixture is the last check.',
  };

  function makePane(cfg) {
    const turns = cfg.turns || [];
    const totalRows = Math.max(48, turns.length * 24 + 16);
    const viewLen = 22;
    return {
      id: cfg.id,
      incarnation: cfg.incarnation || '1',
      agent: cfg.agent,
      status: cfg.status,
      attention: !!cfg.attention,
      attentionReason: cfg.attentionReason || '',
      quiet: !!cfg.quiet,
      stale: false,
      title: cfg.title,
      alias: cfg.alias || '',
      label: cfg.label || '',
      hue: cfg.hue || '',
      notice: cfg.notice || '',
      cwd: cfg.cwd,
      branch: cfg.branch || 'main',
      model: cfg.model || '',
      effort: cfg.effort || '',
      mode: cfg.mode || '',
      contextPct: cfg.contextPct,
      quotaPct: cfg.quotaPct,
      conversation: cfg.conversation || '',
      workers: cfg.workers || 0,
      tasks: cfg.tasks || 0,
      questions: cfg.questions || [],
      ports: cfg.ports || [],
      created: NOW - 4 * HOUR,
      changedAt: NOW - (cfg.changedMinsAgo ?? 4) * MIN,
      turns,
      focusedTurn: turns.length ? turns[turns.length - 1].i : undefined,
      viewport: turns.length
        ? { top: totalRows - viewLen, length: viewLen, total: totalRows, atBottom: true, revision: 'rev-1' }
        : undefined,
      // Host-only fields (stripped or ignored safely by prod React UI)
      _rawCmd: cfg.rawCmd || cfg.agent,
      _diff: cfg.diff || null,
      _evidence: cfg.evidence || '',
      _files: cfg.files || ['src/', 'tests/', 'package.json', 'README.md'],
      _inbox: cfg.inbox || '',
      _lastCometAt: cfg.cometAt || 0,
    };
  }

  const daybookPanes = [
    makePane({
      id: 'preview',
      agent: 'shell',
      status: 'serving',
      title: 'Preview',
      cwd: '/Users/dev/GitHub/daybook',
      branch: 'main',
      ports: [5180],
      rawCmd: 'npm run dev',
      changedMinsAgo: 120,
      files: ['app/', 'calendar/', 'tests/', 'CHANGELOG.md', 'package.json'],
    }),
    makePane({
      id: 'shell',
      agent: 'shell',
      status: 'shell',
      title: 'zsh',
      cwd: '/Users/dev/GitHub/daybook',
      branch: 'main',
      rawCmd: 'zsh',
      changedMinsAgo: 45,
      files: ['app/', 'calendar/', 'tests/', 'CHANGELOG.md', 'package.json'],
    }),
    makePane({
      id: 'calendar',
      agent: 'agy',
      status: 'done',
      attention: true,
      attentionReason: 'result',
      title: 'Week starts now follow the locale',
      hue: 'coral',
      model: 'Gemini Neon',
      effort: 'high',
      mode: 'auto',
      contextPct: 40,
      quotaPct: 93,
      conversation: '890d0a52-cdf4-457e-b9a7-b979328fb18b',
      cwd: '/Users/dev/GitHub/daybook/calendar',
      branch: 'main',
      rawCmd: 'agy',
      changedMinsAgo: 2,
      evidence: '24 tests passed · 2 snapshots verified',
      files: ['fixtures/', 'MonthGrid.tsx', 'WeekHeader.tsx', 'week.test.ts'],
      turns: [
        mkTurn(1, 177, 14, 'Why does Monday appear twice in the month view?', 'The day grid reads the system locale, but the header always starts on Sunday.', 'Inspected WeekHeader.tsx', { edited: false, tools: 2 }),
        mkTurn(2, 150, 18, 'Can the header and grid share the same first day?', 'Both now read the first weekday from the calendar settings.', 'Edited MonthGrid.tsx', { tools: 4 }),
        mkTurn(3, 124, 22, 'Add coverage for the last week of the year.', 'The final week of December stays in a single row. All four boundary cases pass.', 'Ran week.test.ts', { tools: 3 }),
        mkTurn(4, 92, 27, 'Regenerate the snapshots for both week starts.', 'Updated Sunday and Monday snapshots after you approved the new labels.', 'Updated 2 snapshots', { tools: 5, ask: 'Allow the calendar snapshots to be updated?' }),
        mkTurn(5, 55, 12, 'Check the agenda view on narrow screens.', 'The first weekday label clips below 375px. The date grid itself still fits.', 'Checked three widths', { edited: false, tools: 2 }),
        mkTurn(6, 27, 25, 'Keep the weekday labels aligned on small screens. Check both Sunday and Monday starts before you hand it back.', 'The header and grid now share a first weekday. Sunday and Monday starts both line up at 320px.', 'Edited WeekHeader.tsx', { tools: 6 }),
      ],
    }),
    makePane({
      id: 'colors',
      agent: 'agy',
      status: 'done',
      title: 'Weekend labels pass contrast checks',
      hue: 'gold',
      model: 'Gemini Neon',
      effort: 'med',
      mode: 'auto',
      contextPct: 28,
      quotaPct: 93,
      conversation: 'f4287bd2-a7b0-46eb-877e-a3dee88c427b',
      cwd: '/Users/dev/GitHub/daybook',
      branch: 'main',
      rawCmd: 'agy',
      changedMinsAgo: 23,
      files: ['app/', 'calendar/', 'theme.css', 'package.json'],
      turns: [
        mkTurn(1, 171, 27, 'Check the weekend label in dark mode.', 'Saturday’s blue is hard to read against the selected date.', 'Compared theme tokens', { edited: false, tools: 2 }),
        mkTurn(2, 115, 16, 'Use the stronger blue on selection only.', 'Selected dates use the brighter token. Unselected dates are unchanged.', 'Edited theme.css', { tools: 3 }),
        mkTurn(3, 45, 22, 'Check the new colors on both themes.', 'Weekend labels pass in light and dark mode. The active date still uses the accent.', 'Tested 4 color pairs', { tools: 4 }),
      ],
    }),
    makePane({
      id: 'notes',
      agent: 'claude',
      status: 'done',
      title: 'Drafted the calendar release notes',
      alias: 'Release notes',
      hue: 'emerald',
      model: 'Claude Sonnet',
      effort: 'med',
      mode: 'auto',
      contextPct: 32,
      quotaPct: 78,
      conversation: 'd1189cb1-a74e-4559-afa3-03fff838a0cf',
      cwd: '/Users/dev/GitHub/daybook',
      branch: 'main',
      rawCmd: 'claude',
      changedMinsAgo: 15,
      inbox: 'Check the calendar wording against the latest snapshots.',
      files: ['CHANGELOG.md', 'README.md', 'docs/'],
      turns: [
        mkTurn(1, 158, 26, 'Group the changes in this release by feature.', 'The main changes are in the month view, all-day exports and colors.', 'Reviewed 12 commits', { edited: false, tools: 3 }),
        mkTurn(2, 98, 16, 'Write the section about calendar settings.', 'The draft explains how to pick a first weekday and return to the system default.', 'Edited CHANGELOG.md', { tools: 3 }),
        mkTurn(3, 38, 23, 'Shorten the release notes for the App Store.', 'The draft is ready. It covers local dates, week starts and the updated agenda.', 'Edited CHANGELOG.md', { tools: 2 }),
      ],
    }),
    makePane({
      id: 'export',
      agent: 'codex',
      status: 'running',
      title: 'Checking dates in exported calendars',
      alias: 'Export',
      hue: 'emerald',
      model: 'GPT-6.3-Astra',
      effort: 'xhigh',
      mode: 'sbx',
      contextPct: 62,
      quotaPct: 87,
      conversation: '61cda038-73a0-483a-9787-a73f845384c9',
      cwd: '/Users/dev/GitHub/daybook/app',
      branch: 'main',
      rawCmd: 'codex',
      changedMinsAgo: 6,
      diff: [
        'const date = event.toISOString()',
        'const date = localDate(event)',
        'expect(date).toBe("2028-02-29")',
      ],
      files: ['components/', 'export/', 'App.tsx', 'dates.ts', 'export.test.ts'],
      turns: [
        mkTurn(1, 162, 18, 'Can you reproduce the date shift in the exported calendar?', 'The last day of the month moves back one day on machines west of UTC.', 'Ran the export fixtures', { edited: false, tools: 3 }),
        mkTurn(2, 89, 24, 'Keep all-day events in local time. Does that fix the export?', 'All-day events now use the local date. Timed reminders still carry their original offsets.', 'Edited dates.ts', { tools: 5 }),
        mkTurn(3, 6, null, 'Test the export in Tokyo, London, and San Francisco. Include the end of February and the daylight saving change.', 'The local dates match in Tokyo and London. I’m checking the Pacific time change and the leap-day fixture now.', 'Edited export.test.ts', { run: true, tools: 4 }),
      ],
    }),
  ];

  // Exact 3-column layout matching the flagship Daybook demo:
  // Col 1 (Preview / zsh) | Col 2 (Week boundaries / (Weekend colors | Release notes)) | Col 3 (Export)
  const daybookTree = {
    key: 'daybook-root',
    axis: 'x',
    ratio: 0.24,
    children: [
      {
        key: 'daybook-left',
        axis: 'y',
        ratio: 0.5,
        children: [
          { key: 'leaf-preview', tabs: ['preview'], tab: 0 },
          { key: 'leaf-shell', tabs: ['shell'], tab: 0 },
        ],
      },
      {
        key: 'daybook-mid-right',
        axis: 'x',
        ratio: 0.67,
        children: [
          {
            key: 'daybook-mid',
            axis: 'y',
            ratio: 0.52,
            children: [
              { key: 'leaf-calendar', tabs: ['calendar'], tab: 0 },
              {
                key: 'daybook-mid-bot',
                axis: 'x',
                ratio: 0.5,
                children: [
                  { key: 'leaf-colors', tabs: ['colors'], tab: 0 },
                  { key: 'leaf-notes', tabs: ['notes'], tab: 0 },
                ],
              },
            ],
          },
          { key: 'leaf-export', tabs: ['export'], tab: 0 },
        ],
      },
    ],
  };

  function makeSimpleSpace(id, name, branch, idx, specs) {
    const panes = specs.map(([alias, status, prompt, answer, action, follow, final], n) =>
      makePane({
        id: `${id}-${n}`,
        agent: n ? 'codex' : 'agy',
        status,
        title: final,
        alias,
        hue: n ? 'emerald' : 'cyan',
        model: n ? 'GPT-6.3-Astra' : 'Gemini Neon',
        effort: n ? 'xhigh' : 'high',
        mode: n ? 'sbx' : 'auto',
        contextPct: 24 + 6 * idx + 4 * n,
        quotaPct: n ? 87 : 93,
        conversation: `4ca${idx}f3${n}c-e31d-4afb-8681-f3c919172db3`,
        cwd: `/Users/dev/GitHub/${id}`,
        branch,
        rawCmd: n ? 'codex' : 'agy',
        changedMinsAgo: status === 'running' ? 18 : 35 + n * 14,
        turns: [
          mkTurn(1, 160 - n * 20, 34, prompt, answer, action, { tools: 3 }),
          mkTurn(2, status === 'running' ? 22 : 70 - n * 12, status === 'running' ? null : 28, follow, final, action, { run: status === 'running', tools: 4 }),
        ],
      })
    );
    const sh = makePane({
      id: `${id}-sh`,
      agent: 'shell',
      status: 'shell',
      title: 'zsh',
      cwd: `/Users/dev/GitHub/${id}`,
      branch,
      rawCmd: 'zsh',
      changedMinsAgo: 90,
    });
    panes.push(sh);
    const tree = {
      key: `${id}-root`,
      axis: 'x',
      ratio: 0.62,
      children: [
        { key: `${id}-left`, tabs: [panes[0].id], tab: 0 },
        {
          key: `${id}-right`,
          axis: 'y',
          ratio: 0.56,
          children: [
            { key: `${id}-rtop`, tabs: [panes[1].id], tab: 0 },
            { key: `${id}-rbot`, tabs: [sh.id], tab: 0 },
          ],
        },
      ],
    };
    return {
      id,
      name,
      home: `/Users/dev/GitHub/${id}`,
      pinned: idx === 0,
      tree,
      active: panes[0].id,
      panes,
      _memoryNotes: panes.flatMap((p) => p.turns.flatMap((t) => [t.p, t._answer])),
      _memorySummaries: {},
    };
  }

  const spaces = [
    {
      id: 'daybook',
      name: 'Daybook',
      home: '/Users/dev/GitHub/daybook',
      pinned: true,
      tree: daybookTree,
      active: 'export',
      panes: daybookPanes,
      _memoryNotes: [...daybookMemoryNotes],
      _memorySummaries: { ...daybookSummaries },
    },
    makeSimpleSpace('atlas', 'Atlas Docs', 'main', 1, [
      ['Keyboard guide', 'done', 'Check the shortcuts page.', 'Two key combinations still use the old labels.', 'Edited keys.md', 'Update both shortcut examples.', 'Both examples match the keyboard menu.'],
      ['Link checker', 'done', 'Find broken links in the guide.', 'The introduction points to a moved file.', 'Ran link tests', 'Point to the new page and run the checks.', 'All 36 guide links resolve.'],
    ]),
    makeSimpleSpace('sync', 'Cloud sync', 'offline', 2, [
      ['Retry queue', 'done', 'Check the offline retry schedule.', 'The retry queue has no upper limit.', 'Edited retry.ts', 'Limit retries to three attempts.', 'The queue now stops after three attempts.'],
      ['Merge tests', 'running', 'Test competing edits to a single note.', 'Newer edits can overwrite a title.', 'Ran merge.test.ts', 'Cover two clients reconnecting at once.', 'Checking the second client after reconnect.'],
    ]),
    makeSimpleSpace('landing', 'Launch site', 'main', 3, [
      ['Download links', 'done', 'Check the Mac download link.', 'The landing page uses a relative link.', 'Inspected index.html', 'Test the path from the help page too.', 'Both pages point to the current build.'],
      ['Mobile layout', 'done', 'Check the first screen at 375px.', 'The last two links wrap.', 'Edited nav.css', 'Move secondary links into a menu.', 'The menu opens and closes at all four widths.'],
    ]),
  ];

  // Build rich ActivityMark history across all workspaces so the real prod TimelineTab shines
  let markIdSeq = 1;
  const activityMarks = [];
  function pushMark(wsId, pane, at, status, note, extra = {}) {
    activityMarks.push({
      id: markIdSeq++,
      workspace: wsId,
      surface: pane.id,
      incarnation: pane.incarnation,
      epoch: EPOCH,
      at,
      status,
      agent: pane.agent,
      title: pane.alias || pane.title,
      note,
      attentionReason: extra.attentionReason || '',
      outcome: extra.outcome || '',
      turn: extra.turn || '',
    });
  }

  for (const ws of spaces) {
    ws.panes.forEach((p, lane) => {
      if (p.turns.length) {
        // Prior days history for multi-day timeline zoom
        for (const daysAgo of [4, 2, 1]) {
          const base = NOW - daysAgo * DAY - (lane * 37 + daysAgo * 43) * MIN;
          pushMark(ws.id, p, base, 'running', `Earlier session · ${p.alias || p.title}`, { turn: `hist-${daysAgo}` });
          pushMark(ws.id, p, base + 42 * MIN, 'done', `Finished earlier ${String(p.alias || p.title).toLowerCase()} pass.`, { attentionReason: 'result', turn: `hist-${daysAgo}` });
          pushMark(ws.id, p, base + 51 * MIN, 'done', 'Result opened.', { turn: `hist-${daysAgo}` });
        }
        p.turns.forEach((t) => {
          const turnKey = `${p.id}-t${t.i}`;
          pushMark(ws.id, p, t.at, 'running', t.p, { turn: turnKey });
          if (t._ask) {
            pushMark(ws.id, p, t.at + 5 * MIN, 'approve', t._ask, { attentionReason: 'input', turn: turnKey });
            pushMark(ws.id, p, t.at + 15 * MIN, 'running', 'Approved. Updating the snapshots.', { turn: turnKey });
          }
          if (t.dur != null) {
            const endAt = t.at + t.dur;
            const isLatestUnread = p.attention && p.attentionReason === 'result' && t.i === p.turns.length;
            pushMark(ws.id, p, endAt, 'done', t._answer, { attentionReason: 'result', turn: turnKey });
            if (!isLatestUnread) {
              pushMark(ws.id, p, endAt + 2 * MIN, 'done', 'Result opened.', { turn: turnKey });
            }
          }
        });
      } else {
        pushMark(ws.id, p, p.changedAt, p.status, p.title);
      }
    });
  }

  const chiefPane = makePane({
    id: 'chief-0',
    agent: 'codex',
    status: 'done',
    title: 'Chief · ~',
    model: 'GPT-6.3-Astra',
    effort: 'high',
    mode: 'observer',
    contextPct: 18,
    quotaPct: 87,
    conversation: '9f0c2e11-chief-401a-9002-geju00000001',
    cwd: '/Users/dev',
    branch: '',
    turns: [
      mkTurn(
        1,
        14,
        2,
        'Give me a quick fleet status across Daybook and Cloud sync.',
        'Daybook has 1 unread result (Week boundaries — 24 tests + 2 snapshots verified) and 1 running Codex task (Export — Pacific DST fixture). Cloud sync is running Merge tests.',
        'Read fleet status & ChiefMem',
        { edited: false, tools: 2 }
      ),
    ],
  });

  // Mutable host state
  const state = {
    layout: 1,
    publication: 1,
    current: 'daybook',
    mode: EMBED_VIEW ? 'chief' : 'terminal',
    theme: 'luminance',
    sidebar: 256,
    sidebarVisible: !EMBED_VIEW,
    search: false,
    searchText: '',
    zoomed: false,
    petsEnabled: true,
    completionColor: PALETTE[0],
    toast: '',
    toastID: '0',
    history: ['daybook'],
    historyIdx: 0,
    liveHeadersOn: true,
    completionRingsOn: true,
    chief: {
      cli: 'codex',
      guardrail: 'observe',
      split: 0.42,
      fullManifold: !!EMBED_VIEW,
      scope: EMBED_VIEW ? 'daybook' : '',
      memoryWorkspace: 'daybook',
      staged: [],
    },
    reviews: [
      {
        workspace: 'daybook',
        review: 'rev-notes-1',
        target: 'notes',
        incarnation: '1',
        title: 'Release notes · Check calendar wording against latest snapshots',
        revision: '1',
        digest: 'handoff-1',
      },
    ],
    memoryState: {
      daybook: { focus: null, query: '', pinned: new Set(['0:14']), redacted: new Set(), revision: 4 },
      atlas: { focus: null, query: '', pinned: new Set(), redacted: new Set(), revision: 2 },
      sync: { focus: null, query: '', pinned: new Set(), redacted: new Set(), revision: 2 },
      landing: { focus: null, query: '', pinned: new Set(), redacted: new Set(), revision: 2 },
    },
    lastFrames: [],
    openOverlay: null,
  };

  let toastSeq = 0;
  let toastTimer = null;
  function showToast(text) {
    toastSeq += 1;
    state.toast = text;
    state.toastID = String(toastSeq);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = '';
      publish();
    }, 3000);
    publish();
  }

  function currentSpace() {
    return spaces.find((s) => s.id === state.current) || spaces[0];
  }

  function findPane(id, wsId) {
    if (id === chiefPane.id) return { space: currentSpace(), pane: chiefPane };
    if (wsId) {
      const ws = spaces.find((s) => s.id === wsId);
      const p = ws?.panes.find((x) => x.id === id);
      if (p) return { space: ws, pane: p };
    }
    for (const ws of spaces) {
      const p = ws.panes.find((x) => x.id === id);
      if (p) return { space: ws, pane: p };
    }
    return null;
  }

  function buildFleetCounts() {
    return spaces.map((ws) => ({
      workspace: ws.id,
      activeTasks: ws.panes.filter((p) => p.status === 'running').length,
      pendingApprovals: ws.panes.filter((p) => p.attentionReason === 'input').length,
      pendingInbox: ws.id === 'daybook' ? state.reviews.length : 0,
      unread: ws.panes.filter((p) => p.attention).length,
    }));
  }

  function buildBriefing() {
    const ws = spaces.find((s) => s.id === (state.chief.scope || state.current)) || spaces[0];
    const sources = ws.panes
      .filter((p) => p.agent !== 'shell')
      .map((p, i) => ({
        id: `s${i + 1}`,
        surface: p.id,
        incarnation: p.incarnation,
        title: p.alias || p.title,
      }));
    const items =
      ws.id === 'daybook'
        ? [
            { text: 'Week boundaries finished: 24 tests passed and both Sunday/Monday snapshots verified at 320px.', kind: 'progress', sources: ['s1'] },
            { text: 'Decision: keep all-day events in local dates rather than slicing UTC timestamps.', kind: 'decision', sources: ['s4'] },
            { text: 'Pacific DST leap-day export fixture is still running in Export; Release notes ready for final wording review.', kind: 'risk', sources: ['s4', 's3'] },
          ]
        : [
            { text: `${ws.name} panes are synced on branch ${ws.panes[0]?.branch || 'main'}.`, kind: 'progress', sources: sources.slice(0, 1).map((x) => x.id) },
            { text: `Latest summary captured in ChiefMem for handoff to the next agent.`, kind: 'decision', sources: sources.slice(0, 2).map((x) => x.id) },
          ];
    return {
      workspace: ws.id,
      enabled: true,
      count: ws.panes.filter((p) => p.agent !== 'shell').length,
      busy: false,
      report: {
        at: NOW - 3 * MIN,
        headline:
          ws.id === 'daybook'
            ? 'Calendar week starts are verified; Export is finishing Pacific DST checks.'
            : `${ws.name}: ${ws.panes.filter((p) => p.status === 'running').length} active, ${ws.panes.filter((p) => p.agent !== 'shell').length} agents tracked.`,
        items,
        sources,
      },
    };
  }

  function buildSnapshot() {
    const ws = currentSpace();
    const memWsId = state.chief.scope || state.chief.memoryWorkspace || ws.id;
    const memWs = spaces.find((s) => s.id === memWsId) || ws;
    const ms = state.memoryState[memWs.id] || (state.memoryState[memWs.id] = { focus: null, query: '', pinned: new Set(), redacted: new Set(), revision: 1 });
    const memory = buildMemoryView(memWs.id, memWs._memoryNotes, memWs._memorySummaries, ms);

    const projectPane = (p) => {
      // The demo stores attention as a flag. The desktop sidebar reads
      // unread separately, including when the tour turns live headers off.
      const pane = { ...p, unread: p.attention };
      if (state.liveHeadersOn || p.agent === 'shell') return pane;
      return {
        ...pane,
        title: p._rawCmd || p.agent,
        alias: p._rawCmd || p.agent,
        label: '',
        hue: '',
      };
    };

    const projectedSpaces = spaces.map((sp) => ({
      id: sp.id,
      name: sp.name,
      home: sp.home,
      pinned: sp.pinned,
      tree: sp.tree,
      active: sp.active,
      panes: sp.panes.map(projectPane),
    }));

    const scopedMarks = state.chief.scope
      ? activityMarks.filter((m) => m.workspace === state.chief.scope)
      : activityMarks;

    return {
      version: 1,
      epoch: EPOCH,
      layout: String(state.layout),
      publication: String(state.publication),
      profile: 'demo',
      generation: GENERATION,
      mode: state.mode,
      theme: state.theme,
      current: ws.id,
      active: ws.active,
      workspaces: projectedSpaces,
      completionColor: state.completionColor,
      completionPalette: PALETTE,
      petsEnabled: state.petsEnabled,
      desktopNotifications: { enabled: true, sound: false, permission: 'authorized' },
      agyIntegration: {
        health: 'ready',
        pluginInstalled: true,
        pluginUpToDate: true,
        pluginDisabled: false,
        statusLine: 'geju',
        cmuxHooks: [],
        invalidFiles: [],
        summary: 'Antigravity hooks connected',
        detail: 'Live status, turn tracking, and ChiefMem injection active.',
      },
      summary: {
        provider: 'auto',
        model: 'gpt-5.4-mini',
        activeProvider: 'codex',
        activeModel: 'gpt-5.4-mini',
        available: ['codex', 'agy'],
      },
      paneMoves: true,
      navigation: {
        back: state.historyIdx > 0,
        forward: state.historyIdx < state.history.length - 1,
      },
      sidebar: state.sidebar,
      sidebarVisible: state.sidebarVisible,
      chief: state.mode === 'chief',
      search: state.search,
      zoomed: state.zoomed,
      controller: { status: 'ready', gen: '1', hint: '', startup: 42 },
      board: {
        chiefScope: state.chief.scope,
        tickets: [],
        tasks: [],
        approvals: spaces.flatMap((sp) =>
          sp.panes
            .filter((p) => p.attentionReason === 'input')
            .map((p) => ({
              id: `appr-${p.id}`,
              workspace: sp.id,
              surface: p.id,
              incarnation: p.incarnation,
              title: p.alias || p.title,
              question: p.questions[0] || 'Allow this action?',
              at: p.changedAt,
            }))
        ),
        chat: [],
        memory,
        activity: scopedMarks,
        activityTruncated: false,
        relayRunning: false,
        fleet: buildFleetCounts(),
      },
      briefing: buildBriefing(),
      relay: { enabled: false, workspace: ws.id, running: false, control: false, push: false, port: 0 },
      composition: '',
      toolReview: false,
      reviews: state.reviews,
      asking: false,
      toast: state.toast,
      toastID: state.toastID,
      chiefDeck: {
        cli: state.chief.cli,
        guardrail: state.chief.guardrail,
        split: state.chief.split,
        fullManifold: state.chief.fullManifold,
        scope: state.chief.scope,
        memoryWorkspace: memWs.id,
        pane: chiefPane,
        staged: state.chief.staged,
      },
    };
  }

  let publishScheduled = false;
  function publish(bumpLayout = false) {
    if (bumpLayout) state.layout += 1;
    state.publication += 1;
    if (publishScheduled) return;
    publishScheduled = true;
    queueMicrotask(() => {
      publishScheduled = false;
      if (typeof window.gejuReceive === 'function') {
        window.gejuReceive(buildSnapshot());
      }
      renderTerminals();
      syncTrafficLights();
    });
  }

  function syncTrafficLights() {
    const tl = document.getElementById('trafficLights');
    if (!tl) return;
    tl.style.display = state.sidebarVisible && !EMBED_VIEW ? 'flex' : 'none';
  }

  // =========================================================================
  // Fake Ghostty Metal Terminal Overlay + Completion Rings + Pets Sync
  // =========================================================================
  const termLayer = document.getElementById('mockTerminals');
  const petsCanvas = document.getElementById('petsCanvas');
  const petsEngine =
    !EMBED_VIEW && typeof window.WorkspacePetsEngine === 'function'
      ? new window.WorkspacePetsEngine(petsCanvas, termLayer)
      : null;

  function syncPets() {
    petsEngine?.sync(currentSpace(), state.petsEnabled && state.mode === 'terminal' &&
      !state.zoomed && !state.openOverlay);
  }

  function highlightMatch(htmlText) {
    const q = state.search ? state.searchText.trim() : '';
    if (!q) return htmlText;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return htmlText.replace(new RegExp(`(${escaped})`, 'gi'), '<mark class="term-match">$1</mark>');
  }

  function renderPaneTranscript(pane, ws) {
    if (pane.agent === 'shell') {
      if (pane.ports.length) {
        return (
          `<div><span class="term-ok">➜</span> ${escapeHtml(ws.name.toLowerCase())} % npm run dev</div>` +
          `<div style="margin:6px 0"><b class="term-ok">VITE</b> <span class="term-dim">ready in 218 ms</span></div>` +
          `<div>➜ Local <span class="term-file">http://localhost:${pane.ports[0]}/</span></div>` +
          `<div class="term-dim">14:58:07 <span class="term-ok">[vite]</span> hmr update /calendar/WeekHeader.tsx</div>` +
          `<div class="term-prompt"><i class="term-cursor"></i></div>`
        );
      }
      return (
        `<div class="term-dim">Last login today at 13:22 on ttys004</div>` +
        `<div>dev@Mac ${escapeHtml(ws.id)} % git status -sb</div>` +
        `<div class="term-ok">## ${escapeHtml(pane.branch || 'main')}</div>` +
        `<div>dev@Mac ${escapeHtml(ws.id)} % <i class="term-cursor"></i></div>`
      );
    }

    const turns = pane.turns || [];
    return turns
      .map((t, idx) => {
        const latest = idx === turns.length - 1;
        const isFocused = pane.focusedTurn === t.i && turns.length > 1 && pane.focusedTurn !== turns[turns.length - 1].i;
        const showPrompt = pane.agent === 'codex' || !latest || !state.liveHeadersOn;
        const question = latest && pane.attentionReason === 'input' && pane.questions[0];
        const running = latest && pane.status === 'running';
        const parts = [];
        if (showPrompt) {
          parts.push(
            `<button type="button" class="term-question" data-expand-turn="${t.i}" data-pane-id="${escapeHtml(pane.id)}">› ${highlightMatch(escapeHtml(t.p))}</button>`
          );
        }
        if (t._ask) {
          parts.push(`<div class="term-alert">${escapeHtml(t._ask)}</div>`);
          parts.push(`<div class="term-ok">✓ Approved</div>`);
        }
        if (t._action) {
          const [first, ...rest] = t._action.split(' ');
          parts.push(`<div class="term-action"><span>●</span><b>${escapeHtml(first)}</b> ${highlightMatch(escapeHtml(rest.join(' ')))}</div>`);
        }
        if (latest && pane._diff) {
          parts.push(
            `<div class="term-diff">${pane._diff
              .map((line, i) => `<div class="${i === 0 ? 'removed' : 'added'}"><small>${42 + i}</small>${i === 0 ? '−' : '+'} ${highlightMatch(escapeHtml(line))}</div>`)
              .join('')}</div>`
          );
        }
        if (t._answer) {
          parts.push(`<div class="term-reply">${highlightMatch(escapeHtml(t._answer))}</div>`);
        }
        if (latest && pane._evidence) {
          parts.push(`<div class="term-ok">✓ ${escapeHtml(pane._evidence)}</div>`);
        }
        if (latest) {
          if (question) {
            parts.push(`<div class="term-alert">${escapeHtml(question)}</div>`);
            parts.push(`<button type="button" class="term-approve-btn" data-approve-pane="${escapeHtml(pane.id)}">Allow once</button>`);
          } else if (running) {
            parts.push(`<div class="term-live">✳ Working…</div>`);
          } else {
            parts.push(`<div class="term-prompt">› <i class="term-cursor"></i></div>`);
          }
        }
        return `<div class="term-block${isFocused ? ' is-focused-turn' : ''}" data-turn-i="${t.i}">${parts.join('')}</div>`;
      })
      .join('');
  }

  function cometSvgMarkup(a, b) {
    const heads = [28, 78];
    const segs = [
      [26, 0.16],
      [16, 0.24],
      [9, 0.4],
      [4, 0.8],
      [1, 1],
    ];
    return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${heads
      .map(
        (head, idx) =>
          `<g stroke="${idx ? b : a}">${segs
            .map(
              ([len, op]) =>
                `<rect x="0" y="0" width="100" height="100" rx="2" pathLength="100" stroke-dasharray="0 ${head - len} ${len} ${100 - head}" opacity="${op}" ${
                  len === 1 ? 'stroke="#ffffff" stroke-width="2.4"' : 'stroke-width="1.5"'
                } vector-effect="non-scaling-stroke"/>`
            )
            .join('')}</g>`
      )
      .join('')}</svg>`;
  }

  function renderTerminals() {
    if (!termLayer || EMBED_VIEW) return;
    syncPets();
    const hideAll = state.mode === 'settings' || state.mode === 'board' || (state.mode === 'chief' && state.chief.fullManifold);
    if (hideAll || !state.lastFrames.length) {
      termLayer.replaceChildren();
      return;
    }

    const keep = new Set();

    for (const f of state.lastFrames) {
      if (f.w < 12 || f.h < 12) continue;
      const found = findPane(f.key);
      if (!found) continue;
      const { pane, space } = found;
      keep.add(f.key);

      let box = termLayer.querySelector(`.mock-term[data-key="${CSS.escape(f.key)}"]`);
      if (!box) {
        box = document.createElement('div');
        box.className = 'mock-term';
        box.dataset.key = f.key;
        box.innerHTML = `<div class="mock-term-scroll"></div><div class="mock-ring" hidden></div>`;
        termLayer.appendChild(box);
      }

      box.style.left = `${Math.round(f.x)}px`;
      box.style.top = `${Math.round(f.y)}px`;
      box.style.width = `${Math.round(f.w)}px`;
      box.style.height = `${Math.round(f.h)}px`;

      const scroller = box.querySelector('.mock-term-scroll');
      const sig = `${pane.id}|${pane.status}|${pane.attentionReason}|${pane.focusedTurn}|${pane.turns.length}|${state.liveHeadersOn}|${state.search ? state.searchText : ''}|${pane.questions[0] || ''}|${pane.title}`;
      if (scroller.dataset.sig !== sig) {
        scroller.dataset.sig = sig;
        scroller.innerHTML = renderPaneTranscript(pane, space);
        // Scroll to focused turn or bottom
        const focusedBlock =
          pane.focusedTurn && pane.turns.length && pane.focusedTurn !== pane.turns[pane.turns.length - 1].i
            ? scroller.querySelector(`.term-block[data-turn-i="${pane.focusedTurn}"]`)
            : null;
        if (focusedBlock) {
          focusedBlock.scrollIntoView({ block: 'start' });
        } else {
          scroller.scrollTop = scroller.scrollHeight;
        }
      }

      // Completion ring overlay
      const ring = box.querySelector('.mock-ring');
      const showRing = state.completionRingsOn && (pane.attention || pane.attentionReason === 'input');
      if (showRing) {
        const kind = pane.attentionReason === 'input' ? 'input' : pane.attentionReason === 'manual' ? 'manual' : 'result';
        ring.hidden = false;
        ring.style.setProperty('--ring-a', state.completionColor.start);
        ring.style.setProperty('--ring-b', state.completionColor.end);
        const wantComet = kind === 'result' && pane._lastCometAt && Date.now() - pane._lastCometAt < 1550;
        ring.className = `mock-ring kind-${kind}${wantComet ? ' arriving' : ''}`;
        const cometKey = wantComet ? String(pane._lastCometAt) : '';
        if (ring.dataset.comet !== cometKey) {
          ring.dataset.comet = cometKey;
          ring.innerHTML = wantComet ? cometSvgMarkup(state.completionColor.start, state.completionColor.end) : '';
        }
      } else {
        ring.hidden = true;
        ring.innerHTML = '';
        ring.dataset.comet = '';
      }
    }

    for (const child of Array.from(termLayer.children)) {
      if (!keep.has(child.dataset.key)) child.remove();
    }
  }

  // Click inside terminal overlay focuses pane (and handles prompt expand / Allow once)
  if (termLayer) {
    termLayer.addEventListener('click', (e) => {
      const approveBtn = e.target.closest('[data-approve-pane]');
      if (approveBtn) {
        e.stopPropagation();
        approvePane(approveBtn.dataset.approvePane);
        return;
      }
      const promptBtn = e.target.closest('[data-expand-turn]');
      if (promptBtn) {
        e.stopPropagation();
        const found = findPane(promptBtn.dataset.paneId);
        if (found) openExpandPrompt(found.pane, Number(promptBtn.dataset.expandTurn));
        return;
      }
      const box = e.target.closest('.mock-term');
      if (box && box.dataset.key) {
        selectPane(box.dataset.key, false);
      }
    });
  }

  // =========================================================================
  // Core State Actions
  // =========================================================================
  function pushWorkspaceHistory(wsId) {
    if (state.history[state.historyIdx] === wsId) return;
    state.history = state.history.slice(0, state.historyIdx + 1);
    state.history.push(wsId);
    state.historyIdx = state.history.length - 1;
  }

  function selectPane(paneId, preserveUnread = false) {
    const found = findPane(paneId);
    if (!found) return;
    const { space, pane } = found;
    if (pane.id === chiefPane.id) return;
    const switchedSpace = state.current !== space.id;
    state.current = space.id;
    space.active = pane.id;
    if (switchedSpace) pushWorkspaceHistory(space.id);
    if (state.mode !== 'terminal') {
      state.mode = 'terminal';
    }
    if (!preserveUnread && pane.attention && pane.attentionReason !== 'input') {
      pane.attention = false;
      pane.attentionReason = '';
      pane.quiet = false;
    }
    publish(switchedSpace);
  }

  function switchWorkspace(wsId) {
    const ws = spaces.find((s) => s.id === wsId);
    if (!ws) return;
    const changed = state.current !== ws.id;
    state.current = ws.id;
    if (changed) pushWorkspaceHistory(ws.id);
    if (state.mode === 'settings') state.mode = 'terminal';
    publish(changed);
  }

  function approvePane(paneId) {
    const found = findPane(paneId);
    if (!found) return;
    const { space, pane } = found;
    pane.questions = [];
    pane.attention = false;
    pane.attentionReason = '';
    pane.status = 'running';
    pane.changedAt = Date.now();
    pushMark(space.id, pane, Date.now(), 'running', 'Approved in workspace.');
    showToast(`Approved ${pane.alias || pane.title}`);
    setTimeout(() => {
      pane.status = 'done';
      pane.attention = true;
      pane.attentionReason = 'result';
      pane._lastCometAt = Date.now();
      pane.changedAt = Date.now();
      pushMark(space.id, pane, Date.now(), 'done', 'Approved action completed cleanly.', { attentionReason: 'result' });
      publish();
    }, 900);
  }

  function setTurn(pane, turnIndex) {
    if (!pane.turns.length) return;
    const clamped = Math.max(1, Math.min(pane.turns.length, turnIndex));
    pane.focusedTurn = clamped;
    if (pane.viewport) {
      const total = pane.viewport.total;
      const len = pane.viewport.length;
      const frac = pane.turns.length === 1 ? 1 : (clamped - 1) / (pane.turns.length - 1);
      pane.viewport = {
        ...pane.viewport,
        top: Math.round(frac * (total - len)),
        atBottom: clamped === pane.turns.length,
      };
    }
    publish();
  }

  function updateTreeRatio(node, key, value) {
    if (!node || !('children' in node)) return false;
    if (node.key === key) {
      node.ratio = value;
      return true;
    }
    return updateTreeRatio(node.children[0], key, value) || updateTreeRatio(node.children[1], key, value);
  }

  function splitPaneInTree(node, targetId, axis, newPaneId) {
    if (!node) return node;
    if ('children' in node) {
      return {
        ...node,
        children: [
          splitPaneInTree(node.children[0], targetId, axis, newPaneId),
          splitPaneInTree(node.children[1], targetId, axis, newPaneId),
        ],
      };
    }
    if (node.tabs.includes(targetId)) {
      return {
        key: `split-${newPaneId}`,
        axis,
        ratio: 0.5,
        children: [node, { key: `leaf-${newPaneId}`, tabs: [newPaneId], tab: 0 }],
      };
    }
    return node;
  }

  function removePaneFromTree(node, targetId) {
    if (!node) return null;
    if ('children' in node) {
      const a = removePaneFromTree(node.children[0], targetId);
      const b = removePaneFromTree(node.children[1], targetId);
      if (!a) return b;
      if (!b) return a;
      return { ...node, children: [a, b] };
    }
    const nextTabs = node.tabs.filter((t) => t !== targetId);
    if (!nextTabs.length) return null;
    return { ...node, tabs: nextTabs, tab: Math.min(node.tab, nextTabs.length - 1) };
  }

  // =========================================================================
  // Native macOS Overlay Equivalents (Tooltip, Outline, Prompt, Finder, Menu, ⌘K)
  // =========================================================================
  const tooltipEl = document.getElementById('mockTooltip');
  function showTooltip(msg) {
    if (!tooltipEl) return;
    if (msg.hide) {
      tooltipEl.hidden = true;
      return;
    }
    const rowsHtml = (msg.rows || [])
      .map(
        (r) =>
          `<dt>${escapeHtml(r.label)}</dt><dd${r.color ? ` style="color:${escapeHtml(r.color)}"` : ''}>${escapeHtml(r.value)}</dd>`
      )
      .join('');
    tooltipEl.innerHTML =
      `<div class="mock-tip-head">` +
      (msg.glyph ? `<span style="color:${escapeHtml(msg.accent || '#e8e4dc')}">${escapeHtml(msg.glyph)}</span>` : '') +
      `<span class="mock-tip-title">${escapeHtml(msg.title || '')}</span>` +
      (msg.badge ? `<span class="mock-tip-badge">${escapeHtml(msg.badge)}</span>` : '') +
      `</div>` +
      (msg.body ? `<p class="mock-tip-body">${escapeHtml(msg.body)}</p>` : '') +
      (rowsHtml ? `<dl class="mock-tip-rows">${rowsHtml}</dl>` : '') +
      (msg.foot ? `<div class="mock-tip-foot">${escapeHtml(msg.foot)}</div>` : '');
    tooltipEl.hidden = false;

    const tw = tooltipEl.offsetWidth || 260;
    const th = tooltipEl.offsetHeight || 110;
    let left = msg.side === 'left' ? (msg.x || 0) - tw - 10 : (msg.x || 0);
    let top = msg.side === 'left' ? (msg.y || 0) - 10 : (msg.y || 0) - th - 8;
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - th - 8, top));
    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
  }

  const overlayEl = document.getElementById('mockOverlay');
  function closeOverlay() {
    if (!overlayEl) return;
    overlayEl.hidden = true;
    overlayEl.className = 'mock-overlay';
    overlayEl.replaceChildren();
    state.openOverlay = null;
    syncPets();
  }

  function openModal(title, bodyHtml, onReady) {
    if (!overlayEl) return;
    overlayEl.className = 'mock-overlay';
    overlayEl.innerHTML =
      `<div class="mock-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">` +
      `<div class="mock-modal-head"><h3>${escapeHtml(title)}</h3><button type="button" class="mock-modal-close" data-close-overlay>Esc</button></div>` +
      `<div class="mock-modal-body">${bodyHtml}</div>` +
      `</div>`;
    overlayEl.hidden = false;
    state.openOverlay = 'modal';
    syncPets();
    onReady?.(overlayEl);
  }

  function openTurnOutline(pane) {
    const renderRows = (q) => {
      const ql = q.trim().toLowerCase();
      return pane.turns
        .filter((t) => !ql || t.p.toLowerCase().includes(ql) || (t._answer || '').toLowerCase().includes(ql))
        .map(
          (t) =>
            `<button type="button" class="mock-list-row" data-jump-turn="${t.i}">` +
            `<span class="meta">#${t.i}</span><span class="grow">${escapeHtml(t.p)}</span>` +
            `<span class="meta">${t.run ? 'live' : t.dur ? `${Math.round(t.dur / MIN)}m` : ''}</span></button>`
        )
        .join('') || `<div class="term-dim" style="padding:8px 2px">No matching turns.</div>`;
    };
    openModal(
      `Turn outline · ${pane.alias || pane.title}`,
      `<input class="mock-search-input" placeholder="Search ${pane.turns.length} prompts…" data-outline-input />` +
        `<div class="mock-list" data-outline-list>${renderRows('')}</div>`,
      (el) => {
        const input = el.querySelector('[data-outline-input]');
        const list = el.querySelector('[data-outline-list]');
        input.focus();
        input.addEventListener('input', () => {
          list.innerHTML = renderRows(input.value);
        });
        list.addEventListener('click', (ev) => {
          const btn = ev.target.closest('[data-jump-turn]');
          if (!btn) return;
          selectPane(pane.id, false);
          setTurn(pane, Number(btn.dataset.jumpTurn));
          closeOverlay();
        });
      }
    );
  }

  function openExpandPrompt(pane, turnIndex) {
    const turn = pane.turns.find((t) => t.i === turnIndex) || pane.turns[pane.turns.length - 1];
    if (!turn) return;
    openModal(
      `Prompt #${turn.i} of ${pane.turns.length} · ${pane.alias || pane.title}`,
      `<pre class="mock-pre">${escapeHtml(turn.p)}</pre>` +
        `<div class="mock-actions">` +
        `<button type="button" class="mock-btn" data-copy-prompt>Copy prompt</button>` +
        `<button type="button" class="mock-btn primary" data-jump-this>Jump to turn #${turn.i}</button>` +
        `</div>`,
      (el) => {
        el.querySelector('[data-copy-prompt]').addEventListener('click', () => {
          navigator.clipboard?.writeText(turn.p).catch(() => {});
          showToast('Prompt copied');
          closeOverlay();
        });
        el.querySelector('[data-jump-this]').addEventListener('click', () => {
          selectPane(pane.id, false);
          setTurn(pane, turn.i);
          closeOverlay();
        });
      }
    );
  }

  function openFinderPreview(pane) {
    const files = pane._files || ['src/', 'tests/', 'package.json', 'README.md'];
    openModal(
      `Finder preview · ${pane.cwd.replace(/^\/Users\/[^/]+/, '~')}`,
      `<div class="term-dim" style="font-size:12px">Working directory on branch <b>${escapeHtml(pane.branch || 'main')}</b></div>` +
        `<div class="mock-list">${files
          .map((f) => `<div class="mock-list-row" style="cursor:default"><span class="meta">${f.endsWith('/') ? 'DIR' : 'FILE'}</span><span class="grow">${escapeHtml(f)}</span></div>`)
          .join('')}</div>`,
      null
    );
  }

  function openMissionControl() {
    const renderItems = (q) => {
      const ql = q.trim().toLowerCase();
      const rows = [];
      for (const ws of spaces) {
        for (const p of ws.panes) {
          const hay = `${ws.name} ${p.alias} ${p.title} ${p.model} ${p.status}`.toLowerCase();
          if (ql && !hay.includes(ql)) continue;
          rows.push(
            `<button type="button" class="mock-list-row" data-mc-pane="${escapeHtml(p.id)}">` +
              `<span class="meta">${escapeHtml(ws.name)}</span>` +
              `<span class="grow">${escapeHtml(p.alias || p.title)}</span>` +
              `<span class="meta">${escapeHtml(p.attentionReason === 'input' ? 'needs input' : p.attentionReason === 'result' ? 'result' : p.status)}</span>` +
              `</button>`
          );
        }
      }
      return rows.join('') || `<div class="term-dim" style="padding:8px 2px">No matching panes.</div>`;
    };
    openModal(
      'Mission Control  ⌘K',
      `<input class="mock-search-input" placeholder="Jump to any workspace, agent, or pane…" data-mc-input />` +
        `<div class="mock-list" data-mc-list>${renderItems('')}</div>`,
      (el) => {
        const input = el.querySelector('[data-mc-input]');
        const list = el.querySelector('[data-mc-list]');
        input.focus();
        input.addEventListener('input', () => {
          list.innerHTML = renderItems(input.value);
        });
        list.addEventListener('click', (ev) => {
          const btn = ev.target.closest('[data-mc-pane]');
          if (!btn) return;
          selectPane(btn.dataset.mcPane, false);
          closeOverlay();
        });
      }
    );
  }

  function openPalettePicker() {
    openModal(
      'Completion highlight color',
      `<div class="term-dim" style="font-size:12px">Applies live to unread result rings, sidebar badges, and Settings.</div>` +
        `<div class="mock-swatches">${PALETTE.map(
          (c) =>
            `<button type="button" class="mock-swatch${c.key === state.completionColor.key ? ' on' : ''}" data-pick-color="${c.key}">` +
            `<i style="background:linear-gradient(135deg, ${c.start}, ${c.end})"></i><span>${escapeHtml(c.name)}</span></button>`
        ).join('')}</div>`,
      (el) => {
        el.addEventListener('click', (ev) => {
          const btn = ev.target.closest('[data-pick-color]');
          if (!btn) return;
          const found = PALETTE.find((c) => c.key === btn.dataset.pickColor);
          if (!found) return;
          state.completionColor = found;
          const cal = findPane('calendar')?.pane;
          if (cal && cal.attentionReason === 'result') cal._lastCometAt = Date.now();
          publish();
          showToast(`Highlight color: ${found.name}`);
          closeOverlay();
        });
      }
    );
  }

  function openPaneMenu(pane, x, y) {
    if (!overlayEl) return;
    overlayEl.className = 'mock-overlay is-menu';
    const unread = pane.attention;
    overlayEl.innerHTML =
      `<div class="mock-menu" style="left:${Math.min(window.innerWidth - 210, Math.max(8, x || 120))}px;top:${Math.min(window.innerHeight - 230, Math.max(8, y || 80))}px">` +
      `<button type="button" data-pm="toggle-unread">${unread ? 'Mark as read' : 'Mark as unread'}</button>` +
      (pane.turns.length ? `<button type="button" data-pm="outline">Browse prompts…</button>` : '') +
      `<button type="button" data-pm="finder">Reveal in Finder…</button>` +
      `<hr/>` +
      `<button type="button" data-pm="split-x">Split right</button>` +
      `<button type="button" data-pm="split-y">Split down</button>` +
      `<button type="button" data-pm="zoom">${state.zoomed ? 'Unzoom pane' : 'Zoom pane'}</button>` +
      `</div>`;
    overlayEl.hidden = false;
    overlayEl.querySelector('.mock-menu').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-pm]');
      if (!btn) return;
      const act = btn.dataset.pm;
      closeOverlay();
      if (act === 'toggle-unread') {
        pane.attention = !pane.attention;
        pane.attentionReason = pane.attention ? 'manual' : '';
        publish();
      } else if (act === 'outline') {
        openTurnOutline(pane);
      } else if (act === 'finder') {
        openFinderPreview(pane);
      } else if (act === 'split-x' || act === 'split-y') {
        handleSplit(pane.id, act === 'split-x' ? 'x' : 'y');
      } else if (act === 'zoom') {
        state.zoomed = !state.zoomed;
        publish(true);
      }
    });
  }

  function handleSplit(targetId, axis) {
    const ws = currentSpace();
    if (ws.panes.length >= 8) {
      showToast('Demo workspace is at max panes');
      return;
    }
    const newId = `sh-${Date.now().toString(36).slice(-4)}`;
    const newPane = makePane({
      id: newId,
      agent: 'shell',
      status: 'shell',
      title: 'zsh',
      cwd: ws.home,
      branch: ws.panes[0]?.branch || 'main',
    });
    ws.panes.push(newPane);
    ws.tree = splitPaneInTree(ws.tree, targetId, axis, newId);
    ws.active = newId;
    publish(true);
  }

  if (overlayEl) {
    overlayEl.addEventListener('click', (e) => {
      if (e.target === overlayEl || e.target.closest('[data-close-overlay]')) closeOverlay();
    });
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlayEl && !overlayEl.hidden) closeOverlay();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openMissionControl();
    }
  });

  // =========================================================================
  // Memory Receipt Helper (for prod ui/memory-icicle.tsx MemoryDraftStore)
  // =========================================================================
  function emitMemoryReceipt(nonce, ok = true, error = '') {
    if (!nonce) return;
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('geju-memory-receipt', { detail: { nonce, ok, error } }));
    }, 10);
  }

  // =========================================================================
  // Prod WebKit Bridge Implementation: window.webkit.messageHandlers.geju
  // =========================================================================
  function handlePost(msg) {
    if (!msg || typeof msg !== 'object') return;
    const action = msg.action;

    switch (action) {
      case 'hello':
        publish(true);
        if (EMBED_VIEW) {
          setTimeout(() => activateManifoldTab(EMBED_VIEW), 30);
        }
        return;

      case 'frames':
        if (msg.layout !== String(state.layout)) return;
        state.lastFrames = Array.isArray(msg.frames) ? msg.frames : [];
        if (state.mode === 'terminal') petsEngine?.receiveFrames(currentSpace(), msg);
        renderTerminals();
        return;

      case 'select': {
        if (EMBED_VIEW && msg.target) {
          window.parent?.postMessage({ type: 'geju-demo-jump', pane: msg.target }, '*');
          return;
        }
        selectPane(msg.target, !!msg.preserveUnread);
        return;
      }

      case 'workspace':
        switchWorkspace(msg.target);
        return;

      case 'back':
        if (state.historyIdx > 0) {
          state.historyIdx -= 1;
          state.current = state.history[state.historyIdx];
          publish(true);
        }
        return;

      case 'forward':
        if (state.historyIdx < state.history.length - 1) {
          state.historyIdx += 1;
          state.current = state.history[state.historyIdx];
          publish(true);
        }
        return;

      case 'nextAttention': {
        for (const ws of spaces) {
          const hit = ws.panes.find((p) => p.attention || p.attentionReason === 'input');
          if (hit) {
            selectPane(hit.id, false);
            return;
          }
        }
        showToast('All caught up — no unread items');
        return;
      }

      case 'sidebar':
        state.sidebarVisible = !state.sidebarVisible;
        publish(true);
        return;

      case 'width':
        if (typeof msg.value === 'number') {
          state.sidebar = Math.round(msg.value);
          publish(true);
        }
        return;

      case 'ratio':
        if (msg.target && typeof msg.value === 'number') {
          updateTreeRatio(currentSpace().tree, msg.target, msg.value);
          publish(true);
        }
        return;

      case 'zoom':
        state.zoomed = !state.zoomed;
        publish(true);
        return;

      case 'x':
      case 'y':
        handleSplit(msg.target || currentSpace().active, action);
        return;

      case 'close': {
        const ws = currentSpace();
        if (ws.panes.length <= 1) return;
        const idx = ws.panes.findIndex((p) => p.id === msg.target);
        if (idx === -1) return;
        ws.panes.splice(idx, 1);
        ws.tree = removePaneFromTree(ws.tree, msg.target) || { key: ws.panes[0].id, tabs: [ws.panes[0].id], tab: 0 };
        if (ws.active === msg.target) ws.active = ws.panes[0].id;
        publish(true);
        return;
      }

      case 'find':
        state.search = !state.search;
        if (!state.search) state.searchText = '';
        publish(true);
        return;

      case 'search':
        state.searchText = msg.text || '';
        renderTerminals();
        return;

      case 'terminal':
        state.mode = 'terminal';
        publish(true);
        return;

      case 'openChief':
      case 'chief':
        if (state.mode === 'chief' && !state.chief.fullManifold) {
          state.mode = 'terminal';
        } else {
          state.mode = 'chief';
          state.chief.fullManifold = false;
        }
        publish(true);
        return;

      case 'board':
        if (state.mode === 'chief' && state.chief.fullManifold) {
          state.mode = 'terminal';
        } else {
          state.mode = 'chief';
          state.chief.fullManifold = true;
        }
        publish(true);
        return;

      case 'settings':
        state.mode = state.mode === 'settings' ? 'terminal' : 'settings';
        publish(true);
        return;

      case 'chiefScope':
        state.chief.scope = msg.text || '';
        if (msg.text) state.chief.memoryWorkspace = msg.text;
        publish();
        return;

      case 'chiefCli':
        if (msg.text) {
          state.chief.cli = msg.text;
          chiefPane.agent = msg.text;
          publish();
        }
        return;

      case 'chiefGuardrail':
        if (msg.text === 'observe' || msg.text === 'direct') {
          state.chief.guardrail = msg.text;
          chiefPane.mode = msg.text === 'observe' ? 'observer' : 'manage';
          publish();
        }
        return;

      case 'chiefSplit':
        if (typeof msg.value === 'number') {
          state.chief.split = msg.value;
          publish(true);
        }
        return;

      case 'chiefRestart':
        showToast(`Chief (${state.chief.cli}) ready in ~`);
        return;

      case 'theme':
        if (msg.text) {
          state.theme = msg.text;
          publish();
        }
        return;

      case 'completionColor': {
        const val = (msg.text || '').toLowerCase();
        const preset = PALETTE.find((c) => c.key === val);
        if (preset) {
          state.completionColor = preset;
        } else if (/^#[0-9a-f]{6}$/i.test(val)) {
          state.completionColor = { key: val, name: 'Custom', start: val, end: val };
        }
        publish();
        return;
      }

      case 'petsEnabled':
        state.petsEnabled = msg.value !== undefined ? !!msg.value : !state.petsEnabled;
        publish();
        return;

      case 'tooltip':
        showTooltip(msg);
        return;

      case 'copyText':
        if (msg.text) navigator.clipboard?.writeText(msg.text).catch(() => {});
        showToast('Copied to clipboard');
        return;

      case 'turnOutline': {
        const found = findPane(msg.target || currentSpace().active);
        if (found) openTurnOutline(found.pane);
        return;
      }

      case 'expandPrompt': {
        const found = findPane(msg.target || currentSpace().active);
        if (found) openExpandPrompt(found.pane, msg.turn || found.pane.focusedTurn);
        return;
      }

      case 'prevTurn': {
        const found = findPane(msg.target || currentSpace().active);
        if (found) setTurn(found.pane, (found.pane.focusedTurn || found.pane.turns.length) - 1);
        return;
      }

      case 'nextTurn': {
        const found = findPane(msg.target || currentSpace().active);
        if (found) setTurn(found.pane, (found.pane.focusedTurn || 1) + 1);
        return;
      }

      case 'jumpTurn': {
        const found = findPane(msg.target || currentSpace().active);
        if (found && msg.turn) setTurn(found.pane, Number(msg.turn));
        return;
      }

      case 'scrollBottom': {
        const found = findPane(msg.target || currentSpace().active);
        if (found && found.pane.turns.length) setTurn(found.pane, found.pane.turns.length);
        return;
      }

      case 'scrubRows': {
        const found = findPane(msg.target || currentSpace().active);
        if (found && found.pane.viewport && typeof msg.row === 'number') {
          const vp = found.pane.viewport;
          const maxTop = Math.max(1, vp.total - vp.length);
          const top = Math.max(0, Math.min(maxTop, Math.round(msg.row)));
          const frac = top / maxTop;
          const idx = Math.max(1, Math.min(found.pane.turns.length, Math.round(frac * (found.pane.turns.length - 1)) + 1));
          found.pane.viewport = { ...vp, top, atBottom: top >= maxTop - 1 };
          found.pane.focusedTurn = idx;
          publish();
        }
        return;
      }

      case 'paneMenu': {
        const found = findPane(msg.target || currentSpace().active);
        if (found) openPaneMenu(found.pane, msg.x, msg.y);
        return;
      }

      case 'revealInFinder': {
        const found = findPane(msg.target || currentSpace().active);
        if (found) openFinderPreview(found.pane);
        return;
      }

      case 'missionControl':
        openMissionControl();
        return;

      case 'reviewTool': {
        const rev = state.reviews[0];
        if (!rev) return;
        openModal(
          'Agent handoff · Release notes',
          `<div class="mock-pre">${escapeHtml(rev.title)}\n\nFrom: Week boundaries (Gemini Neon)\nTo: Release notes (Claude Sonnet)\nNote: Check the calendar wording against the latest Sunday & Monday snapshots.</div>` +
            `<div class="mock-actions">` +
            `<button type="button" class="mock-btn" data-jump-rev>Open Release notes pane</button>` +
            `<button type="button" class="mock-btn primary" data-clear-rev>Mark reviewed</button>` +
            `</div>`,
          (el) => {
            el.querySelector('[data-jump-rev]').addEventListener('click', () => {
              closeOverlay();
              selectPane('notes', false);
            });
            el.querySelector('[data-clear-rev]').addEventListener('click', () => {
              state.reviews = state.reviews.slice(1);
              closeOverlay();
              showToast('Handoff marked reviewed');
            });
          }
        );
        return;
      }

      case 'markUnread': {
        const found = findPane(msg.target);
        if (found) {
          found.pane.attention = true;
          found.pane.attentionReason = 'manual';
          publish();
        }
        return;
      }

      case 'workspaceName': {
        const ws = spaces.find((s) => s.id === msg.target);
        if (ws && msg.text) {
          ws.name = msg.text;
          publish();
        }
        return;
      }

      // ChiefMem interactive controls inside prod MemoryIcicle
      case 'memoryInspect': {
        const wsId = msg.workspace || state.chief.memoryWorkspace || state.current;
        const ms = state.memoryState[wsId] || (state.memoryState[wsId] = { focus: null, query: '', pinned: new Set(), redacted: new Set(), revision: 1 });
        if (msg.level !== undefined && msg.lo !== undefined && msg.level !== null && msg.lo !== null) {
          ms.focus = `${msg.level}:${msg.lo}`;
        } else if (msg.clearFocus) {
          ms.focus = null;
        }
        if (msg.query !== undefined) ms.query = msg.query || '';
        state.chief.memoryWorkspace = wsId;
        publish();
        return;
      }

      case 'memoryNote': {
        const wsId = msg.workspace || state.chief.memoryWorkspace || state.current;
        const ws = spaces.find((s) => s.id === wsId) || currentSpace();
        const ms = state.memoryState[ws.id];
        if (msg.text && msg.text.trim()) {
          ws._memoryNotes.push(msg.text.trim());
          ms.revision += 1;
        }
        emitMemoryReceipt(msg.nonce, true);
        publish();
        showToast('Saved note to ChiefMem');
        return;
      }

      case 'memoryPin': {
        const wsId = msg.workspace || state.chief.memoryWorkspace || state.current;
        const ms = state.memoryState[wsId];
        const key = `${msg.level}:${msg.lo}`;
        if (ms) {
          if (msg.pinned === false || (msg.pinned === undefined && ms.pinned.has(key))) ms.pinned.delete(key);
          else ms.pinned.add(key);
          ms.revision += 1;
        }
        emitMemoryReceipt(msg.nonce, true);
        publish();
        return;
      }

      case 'memoryEdit': {
        const wsId = msg.workspace || state.chief.memoryWorkspace || state.current;
        const ws = spaces.find((s) => s.id === wsId) || currentSpace();
        const ms = state.memoryState[ws.id];
        if (msg.level === 0 && typeof msg.lo === 'number' && msg.text) {
          ws._memoryNotes[msg.lo] = msg.text;
          ms.revision += 1;
        } else if (typeof msg.level === 'number' && typeof msg.lo === 'number' && msg.text) {
          const span = 1 << msg.level;
          ws._memorySummaries[`${msg.lo}:${span}`] = msg.text;
          ms.revision += 1;
        }
        emitMemoryReceipt(msg.nonce, true);
        publish();
        return;
      }

      case 'memoryRedact':
      case 'memoryForget':
      case 'memoryAblate': {
        const wsId = msg.workspace || state.chief.memoryWorkspace || state.current;
        const ms = state.memoryState[wsId];
        if (ms && typeof msg.lo === 'number') {
          const span = 1 << (msg.level || 0);
          for (let seq = msg.lo; seq < msg.lo + span; seq++) ms.redacted.add(seq);
          ms.revision += 1;
        }
        emitMemoryReceipt(msg.nonce, true);
        publish();
        return;
      }

      case 'fault':
        console.error('[geju prod ui fault]', msg.detail || msg);
        return;

      default:
        return;
    }
  }

  window.webkit = {
    messageHandlers: {
      geju: { postMessage: handlePost },
    },
  };

  // =========================================================================
  // Parent-Page Communication (Feature Tour, Simulations, Manifold Actions)
  // =========================================================================
  function activateManifoldTab(viewName) {
    const labelMap = { timeline: 'Timeline', memory: 'Memory', briefing: 'Briefing', search: 'Search' };
    const want = labelMap[viewName];
    if (!want) return;
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    const btn = tabs.find((b) => (b.textContent || '').trim().toLowerCase().includes(want.toLowerCase()));
    if (btn) btn.click();
  }

  function renderXray(pins) {
    const layer = document.getElementById('xrayLayer');
    if (!layer) return;
    if (!pins || !pins.length) {
      layer.replaceChildren();
      return;
    }
    layer.innerHTML = pins
      .map(
        (pin) =>
          `<div class="xray-pin" style="left:${escapeHtml(pin.x)};top:${escapeHtml(pin.y)}">` +
          `<b>${escapeHtml(pin.title)}</b><span>${escapeHtml(pin.body)}</span></div>`
      )
      .join('');
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'geju-layers') {
      const layers = data.layers || {};
      for (const [id, on] of Object.entries(layers)) {
        document.documentElement.dataset[id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(!!on);
        document.documentElement.setAttribute(`data-${id}`, String(!!on));
      }
      state.liveHeadersOn = layers['live-headers'] !== false;
      state.completionRingsOn = layers['completion-rings'] !== false;
      state.petsEnabled = layers['workspace-pets'] !== false;
      publish(true);
      return;
    }

    if (data.type === 'geju-xray') {
      renderXray(data.pins || []);
      return;
    }

    if (data.type === 'geju-sim') {
      const act = data.action;
      if (act === 'finish') {
        const ws = spaces[0];
        state.current = ws.id;
        state.mode = 'terminal';
        const cal = ws.panes.find((p) => p.id === 'calendar');
        const exp = ws.panes.find((p) => p.id === 'export');
        if (exp) ws.active = exp.id;
        if (cal) {
          cal.status = 'done';
          cal.attention = true;
          cal.attentionReason = 'result';
          cal._lastCometAt = Date.now();
          cal.changedAt = Date.now();
        }
        publish(true);
        return;
      }
      if (act === 'approval') {
        const ws = spaces[0];
        state.current = ws.id;
        state.mode = 'terminal';
        const exp = ws.panes.find((p) => p.id === 'export');
        if (exp) {
          exp.status = 'approve';
          exp.attention = true;
          exp.attentionReason = 'input';
          exp.questions = ['Allow `npm test -- export.test.ts` to write updated timezone snapshots?'];
          exp.changedAt = Date.now();
          pushMark(ws.id, exp, Date.now(), 'approve', exp.questions[0], { attentionReason: 'input' });
        }
        publish(true);
        return;
      }
      if (act === 'topic') {
        const ws = spaces[0];
        state.current = ws.id;
        state.mode = 'terminal';
        const col = ws.panes.find((p) => p.id === 'colors');
        if (col) {
          const nextNum = col.turns.length + 1;
          col.title = 'Auditing mobile footer spacing tokens';
          col.turns.push(
            mkTurn(
              nextNum,
              0,
              1,
              'Switch to the mobile footer: tighten vertical padding so it stops crowding the bottom dock.',
              'Reduced footer vertical padding by 6px below 700px and verified contrast across both themes.',
              'Edited footer.css',
              { tools: 3 }
            )
          );
          col.focusedTurn = nextNum;
          col.attention = true;
          col.attentionReason = 'result';
          col._lastCometAt = Date.now();
          col.changedAt = Date.now();
        }
        publish(true);
        return;
      }
      if (act === 'outline') {
        const cal = findPane('calendar')?.pane || currentSpace().panes[0];
        if (cal) openTurnOutline(cal);
        return;
      }
      if (act === 'folder') {
        const p = findPane(currentSpace().active)?.pane || currentSpace().panes[0];
        if (p) openFinderPreview(p);
        return;
      }
      if (act === 'palette') {
        openPalettePicker();
        return;
      }
      if (act === 'jumpPane' && data.pane) {
        selectPane(data.pane, false);
        return;
      }
    }

    if (data.type === 'geju-embed-action') {
      if (data.action === 'focusApproval') {
        state.chief.scope = 'daybook';
        publish();
        setTimeout(() => {
          activateManifoldTab('timeline');
          const errBtn = document.querySelector('.tl-mark.error, .tl-event.error, [data-signal="input"]');
          if (errBtn) errBtn.click();
        }, 40);
      } else if (data.action === 'previewWake') {
        state.chief.scope = 'daybook';
        state.chief.memoryWorkspace = 'daybook';
        publish();
        setTimeout(() => {
          activateManifoldTab('memory');
          const wakeBtn = Array.from(document.querySelectorAll('button')).find((b) =>
            (b.textContent || '').trim().toLowerCase().startsWith('wake')
          );
          if (wakeBtn) wakeBtn.click();
        }, 40);
      }
    }
  });
})();
