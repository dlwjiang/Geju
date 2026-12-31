// Geju marketing site controller — drives the live prod UI embeds (website/prod/embed.html)
// via postMessage so zero workspace/Manifold UI is duplicated outside prod ui/.
(() => {
  const LAYERS = [
    {
      id: 'flight-strips',
      num: '01',
      title: 'Flight strips',
      paper: 'Edward Tufte · Small multiples',
      bad: 'One label per project hides the names and statuses of individual agents.',
      good: 'Choose a row to focus an agent or shell. The column on the right shows activity, time or a server port.',
      xrayGood: [{ title: 'Flight strips', body: 'Scan the status column to find who needs you.', x: '3%', y: '31%' }],
      xrayBad: [{ x: '2%', y: '18%', title: 'Repeated paths', body: 'Each project repeats its path and branch.' }],
    },
    {
      id: 'trench-extrusion',
      num: '02',
      title: 'Active workspace',
      paper: 'Don Norman · Natural mapping',
      bad: 'A flat selection makes it harder to tell which project owns the open panes.',
      good: 'The selected project joins its panes at the divider. Switch projects to move the highlight.',
      xrayGood: [{ title: 'Active workspace', body: 'Follow the selected project into its panes.', x: '8%', y: '18%' }],
      xrayBad: [{ x: '2%', y: '6%', title: 'Selection', body: 'A blue fill marks the selected project.' }],
    },
    {
      id: 'live-headers',
      num: '03',
      title: 'Prompts and titles',
      paper: 'Bret Victor · Magic Ink',
      bad: 'A command name tells you very little about the last request or the agent’s reply.',
      good: 'Use the numbered button to search turns. Click a prompt to read the full request or use the ticks along the edge to jump.',
      xrayGood: [{ title: 'Prompts and titles', body: 'Click the turn number to browse earlier prompts.', x: '44%', y: '12%' }],
      xrayBad: [{ x: '62%', y: '4%', title: 'Old titles', body: 'The launch command stays in the tab as the conversation changes.' }],
    },
    {
      id: 'completion-rings',
      num: '04',
      title: 'Completion rings',
      paper: 'Mark Weiser and John Seely Brown · Calm technology',
      bad: 'You have to read several panes to find the agent waiting for permission.',
      good: 'Replay a finish. Two lights circle the result and leave a glow until you open it. A steady coral border marks a question.',
      xrayGood: [{ title: 'Completion rings', body: 'Open a result to clear the glow.', x: '44%', y: '34%' }],
      xrayBad: [{ x: '62%', y: '58%', title: 'Activity', body: 'The narrow divider gives little away about which task just finished.' }],
    },
    {
      id: 'cockpit',
      num: '05',
      title: 'Model and usage',
      paper: 'Edward Tufte · Sparklines',
      bad: 'Each tool prints its usage details in a different place. New output can push them out of view.',
      good: 'The footer shows effort, context and quota. Copy a session ID or click the branch to open the current folder.',
      xrayGood: [{ title: 'Model and usage', body: 'Choose the branch to see the working folder.', x: '44%', y: '53%' }],
      xrayBad: [{ x: '29%', y: '42%', title: 'Scrollback', body: 'Model details move out of view as a command runs.' }],
    },
    {
      id: 'chiefmem',
      num: '06',
      title: 'Chief and Manifold',
      paper: 'Bret Victor · Ladder of abstraction',
      bad: 'A new agent needs the decisions made in previous terminals, which may be hundreds of lines back.',
      good: 'Open Chief for a briefing. Manifold shows the timeline, searchable notes and the memory passed to a new agent.',
      xrayGood: [{ title: 'Chief and Manifold', body: 'Open Chief or Manifold for the wider picture.', x: '2%', y: '13%' }],
      xrayBad: [{ x: '4%', y: '15%', title: 'Project list', body: 'Open past terminals separately to recover context.' }],
    },
    {
      id: 'comms-hub',
      num: '07',
      title: 'Agent inbox',
      paper: 'Actor model · Message passing',
      bad: 'When one agent needs a second opinion, you copy its request into another pane and carry the answer back.',
      good: 'Open Mission Control to find a task, or select Review in the toolbar to read a handoff.',
      xrayGood: [{ title: 'Agent inbox', body: 'Jump across agents with Mission Control or inspect pending handoffs.', x: '68%', y: '8%' }],
      xrayBad: [{ x: '66%', y: '16%', title: 'Separate sessions', body: 'Adjacent terminals have separate conversations.' }],
    },
    {
      id: 'workspace-pets',
      num: '08',
      title: 'Workspace pets',
      paper: 'Bret Victor · Stop Drawing Dead Fish',
      bad: 'To check on a background session, you need to read its title or scan the output.',
      good: 'Hover in a background pane to play. Your pet follows the toy across panes. Hold over another pet to switch toys. Shake side to side to drop kibble. The jar holds nine pieces and refills as pets eat. Click or return to the active pane to get back to work.',
      xrayGood: [{ title: 'Workspace pets', body: 'Shake side to side to drop kibble. The jar refills as pets eat. Click to return to work.', x: '36%', y: '54%' }],
      xrayBad: [{ x: '64%', y: '72%', title: 'Background pane', body: 'You can read the last few lines to see what changed.' }],
    },
  ];

  const el = (id) => document.getElementById(id);
  const escapeHtml = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const workbench = el('workbench');
  const gejuFrame = el('gejuFrame');
  const timelineFrame = el('timelineFrame');
  const memoryFrame = el('memoryFrame');
  const layersListEl = el('layersList');
  const layerDetailEl = el('layerDetail');
  const stepDotsEl = el('stepDots');
  const stageLabelEl = el('stageLabel');
  const layerCounterEl = el('layerCounter');
  const btnXray = el('btnXray');
  const btnPrev = el('btnPrev');
  const btnNext = el('btnNext');
  const tourModeBtn = el('tourMode');
  const demoLive = el('demoLive');

  const state = {
    layers: Object.fromEntries(LAYERS.map((l) => [l.id, true])),
    tour: false,
    focusedLayerIndex: LAYERS.length - 1,
    xray: false,
  };

  function postTo(frame, payload) {
    try {
      frame?.contentWindow?.postMessage(payload, '*');
    } catch (_) {
      // Ignore cross-frame race before iframe finishes loading
    }
  }

  function activeCount() {
    return LAYERS.filter((l) => state.layers[l.id]).length;
  }

  function currentXrayPins() {
    if (!state.xray) return [];
    const layer = LAYERS[state.focusedLayerIndex];
    if (!layer) return [];
    return state.layers[layer.id] ? layer.xrayGood : layer.xrayBad;
  }

  function syncWorkspaceFrame() {
    postTo(gejuFrame, { type: 'geju-layers', layers: state.layers });
    postTo(gejuFrame, { type: 'geju-xray', pins: currentXrayPins() });
  }

  function announce(text) {
    if (demoLive) demoLive.textContent = text;
  }

  function setTour(open) {
    state.tour = !!open;
    workbench.dataset.tour = String(state.tour);
    tourModeBtn.setAttribute('aria-expanded', String(state.tour));
    tourModeBtn.textContent = state.tour ? 'Hide tour ↑' : 'Feature tour ↓';
  }

  function setStepCount(count) {
    const n = Math.max(0, Math.min(LAYERS.length, count));
    LAYERS.forEach((layer, idx) => {
      state.layers[layer.id] = idx < n;
    });
    state.focusedLayerIndex = Math.max(0, n - 1);
    render();
  }

  function render() {
    const count = activeCount();
    layerCounterEl.textContent = `${count} / ${LAYERS.length}`;
    btnXray.setAttribute('aria-pressed', String(state.xray));

    const focused = LAYERS[state.focusedLayerIndex] || LAYERS[0];
    if (count === 0) stageLabelEl.textContent = 'Plain terminal';
    else if (count === LAYERS.length) stageLabelEl.textContent = 'Full workspace';
    else stageLabelEl.textContent = `${focused.num} · ${focused.title}`;

    btnPrev.disabled = count === 0;
    btnNext.disabled = count === LAYERS.length;

    // 8 horizontal layer toggle cards
    layersListEl.innerHTML = LAYERS.map((layer, idx) => {
      const on = !!state.layers[layer.id];
      const isFocused = idx === state.focusedLayerIndex;
      return (
        `<div class="layer-card${on ? ' active-on' : ''}${isFocused ? ' focused' : ''}" data-layer-idx="${idx}">` +
        `<button type="button" class="layer-summary" data-focus-layer="${idx}">` +
        `<span class="layer-num">${layer.num}</span>` +
        `<span class="layer-title">${escapeHtml(layer.title)}</span>` +
        `</button>` +
        `<button type="button" class="toggle-switch" role="switch" aria-checked="${on}" aria-label="Toggle ${escapeHtml(layer.title)}" data-toggle-layer="${layer.id}" data-layer-idx="${idx}"></button>` +
        `</div>`
      );
    }).join('');

    // Tour step dots (0 = plain terminal, 1..8 = each layer)
    stepDotsEl.innerHTML =
      `<button type="button" class="step-pill${count === 0 ? ' focused' : ''}" data-step="0" title="Plain terminal">0</button>` +
      LAYERS.map((layer, idx) => {
        const on = !!state.layers[layer.id];
        const isFocused = count > 0 && idx === state.focusedLayerIndex;
        return `<button type="button" class="step-pill${on ? ' on' : ''}${isFocused ? ' focused' : ''}" data-step="${idx + 1}" title="${layer.num} · ${escapeHtml(layer.title)}">${idx + 1}</button>`;
      }).join('');

    // Design walkthrough detail panel
    const on = !!state.layers[focused.id];
    layerDetailEl.innerHTML =
      `<div class="detail-meta">` +
      `<span class="detail-kicker">${focused.num} · ${on ? 'Active' : 'Off'}</span>` +
      `<h3 class="detail-title">${escapeHtml(focused.title)}</h3>` +
      `<span class="detail-paper">${escapeHtml(focused.paper)}</span>` +
      `<div class="layer-card-actions">` +
      `<button type="button" class="layer-mini-btn" data-toggle-layer="${focused.id}" data-layer-idx="${state.focusedLayerIndex}">${on ? 'Turn off to compare' : 'Turn on'}</button>` +
      `</div>` +
      `</div>` +
      `<div class="detail-col"><span class="layer-section-lbl">Before</span><p class="layer-copy">${escapeHtml(focused.bad)}</p></div>` +
      `<div class="detail-col"><span class="layer-section-lbl good">With Geju</span><p class="layer-copy">${escapeHtml(focused.good)}</p></div>`;

    syncWorkspaceFrame();
  }

  // Event wiring
  gejuFrame.addEventListener('load', () => {
    syncWorkspaceFrame();
  });

  layersListEl.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-toggle-layer]');
    if (toggle) {
      const id = toggle.dataset.toggleLayer;
      const idx = Number(toggle.dataset.layerIdx);
      state.layers[id] = !state.layers[id];
      state.focusedLayerIndex = idx;
      render();
      announce(`${LAYERS[idx].title} ${state.layers[id] ? 'enabled' : 'disabled'}`);
      return;
    }
    const focus = e.target.closest('[data-focus-layer]');
    if (focus) {
      state.focusedLayerIndex = Number(focus.dataset.focusLayer);
      if (!state.tour) setTour(true);
      render();
    }
  });

  layerDetailEl.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-toggle-layer]');
    if (!toggle) return;
    const id = toggle.dataset.toggleLayer;
    const idx = Number(toggle.dataset.layerIdx);
    state.layers[id] = !state.layers[id];
    state.focusedLayerIndex = idx;
    render();
  });

  stepDotsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-step]');
    if (!btn) return;
    setStepCount(Number(btn.dataset.step));
  });

  el('btnAll').addEventListener('click', () => setStepCount(LAYERS.length));
  el('btnNone').addEventListener('click', () => setStepCount(0));
  btnPrev.addEventListener('click', () => setStepCount(activeCount() - 1));
  btnNext.addEventListener('click', () => setStepCount(activeCount() + 1));

  btnXray.addEventListener('click', () => {
    state.xray = !state.xray;
    render();
    announce(state.xray ? 'X-ray annotations shown' : 'X-ray annotations hidden');
  });

  tourModeBtn.addEventListener('click', () => setTour(!state.tour));

  el('heroStartTour').addEventListener('click', () => {
    setTour(true);
    setStepCount(0);
    workbench.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  el('heroReset').addEventListener('click', () => {
    setStepCount(0);
  });

  // Live simulation & quick-action triggers forwarded into real prod UI iframe
  el('simFinish').addEventListener('click', () => {
    state.layers['completion-rings'] = true;
    render();
    postTo(gejuFrame, { type: 'geju-sim', action: 'finish' });
    announce('Replayed completion ring on Week boundaries');
  });
  el('simApproval').addEventListener('click', () => {
    state.layers['completion-rings'] = true;
    render();
    postTo(gejuFrame, { type: 'geju-sim', action: 'approval' });
    announce('Simulated approval request on Export');
  });
  el('simTopicShift').addEventListener('click', () => {
    state.layers['live-headers'] = true;
    render();
    postTo(gejuFrame, { type: 'geju-sim', action: 'topic' });
    announce('Updated pane title after topic shift');
  });

  document.querySelectorAll('[data-demo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      postTo(gejuFrame, { type: 'geju-sim', action: btn.dataset.demo });
    });
  });

  // Manifold story triggers -> real prod Timeline & Memory iframes
  el('exampleRewind').addEventListener('click', () => {
    postTo(timelineFrame, { type: 'geju-embed-action', action: 'focusApproval' });
  });
  el('exampleWake').addEventListener('click', () => {
    postTo(memoryFrame, { type: 'geju-embed-action', action: 'previewWake' });
  });

  // Jumping to a pane from Timeline / Memory Manifold scrolls back up and focuses it in the main workspace
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.type !== 'geju-demo-jump' || !data.pane) return;
    postTo(gejuFrame, { type: 'geju-sim', action: 'jumpPane', pane: data.pane });
    workbench.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Keyboard shortcuts for walkthrough when focus is on the parent page
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (!state.tour) setTour(true);
      setStepCount(activeCount() + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!state.tour) setTour(true);
      setStepCount(activeCount() - 1);
    } else if (e.key.toLowerCase() === 'x') {
      state.xray = !state.xray;
      render();
    } else if (/^[0-8]$/.test(e.key)) {
      if (!state.tour) setTour(true);
      setStepCount(Number(e.key));
    }
  });

  // Copy install commands button
  const copyBtn = el('btnCopyInstall');
  const installCode = el('installCommands');
  if (copyBtn && installCode) {
    copyBtn.addEventListener('click', async () => {
      const text = Array.from(installCode.querySelectorAll('span'))
        .map((s) => s.textContent.trim())
        .join('\n');
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = 'Copied';
      } catch (_) {
        copyBtn.textContent = 'Copy manually';
      }
      setTimeout(() => {
        copyBtn.textContent = 'Copy';
      }, 1800);
    });
  }

  render();
})();
