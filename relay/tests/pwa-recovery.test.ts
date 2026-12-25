import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync('public/app.js', 'utf8');

// Run the actual PWA handlers against a minimal DOM and controllable timers.
function loadPwa() {
  const timers = new Map<number, { run: () => void; ms: number }>();
  const attempts: Record<string, unknown>[] = [];
  const messages: string[] = [];
  let nextId = 0;
  let prismClicks = 0;
  const form = new EventTarget();
  const input = { value: '' };
  const output = { childNodes: [] as unknown[], insertBefore(fragment: unknown[]) { this.childNodes.push(...fragment); } };
  const noop = () => {};
  const element = {
    style: { setProperty: noop }, classList: { toggle: noop, contains: () => true },
    appendChild: noop, setAttribute: noop, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop,
  };
  const prism = { ...element, addEventListener(name: string) { if (name === 'click') prismClicks++; } };
  const nodes = new Map<string, unknown>([
    ['prism-output', prism], ['composer-form', form], ['prompt-input', { ...element, ...input }],
    ['terminal-output', { ...element, ...output }],
  ]);
  const sandbox = vm.createContext({
    document: {
      hidden: false, documentElement: element, head: element, addEventListener: noop,
      getElementById: (id: string) => nodes.get(id) ?? element,
      createElement: () => ({ ...element }),
      createDocumentFragment() {
        const nodes: unknown[] = [];
        return Object.assign(nodes, { append: (node: unknown) => nodes.push(node) });
      },
      querySelector: () => null, querySelectorAll: () => [],
    },
    window: { location: { protocol: 'https:', host: 'test.invalid' }, addEventListener: noop },
    navigator: { onLine: true }, localStorage: { getItem: () => null, setItem: noop },
    TextEncoder, AbortController, URLSearchParams,
    WebSocket: class { static OPEN = 1; readyState = 0; },
    EventSource: { OPEN: 1 },
    setTimeout(run: () => void, ms: number) {
      timers.set(++nextId, { run, ms });
      return nextId;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  vm.runInContext(source.replace('void bootstrap();', ''), sandbox);
  Object.assign(sandbox, {
    connectStream: (args: Record<string, unknown>) => attempts.push(args),
    recordConnEvent: noop, setConnPhase: noop, syncControlLockState: noop,
    showToast: (message: string) => messages.push(message),
  });
  const state = vm.runInContext('appState', sandbox);
  Object.assign(state, {
    selectedSurface: 's', selectedWorkspace: 'w', screenConfirmedFor: 's',
    snapshot: { workspaces: [{ ref: 'w', surfaces: [{ ref: 's' }] }] },
    sseClientId: 'id', sseHeartbeatMs: 6000, eventSource: { readyState: 1, close: noop },
    connectionStatus: 'ok', connectionText: 'Live',
  });
  function fire(id: number) {
    const timer = timers.get(id);
    assert.ok(timer, 'expected an armed timer');
    timers.delete(id);
    timer.run();
  }
  return { sandbox, state, form, attempts, messages, timers, fire, prismClicks: () => prismClicks };
}

test('an idle SSE mode switch needs no push, and footer refreshes bind no extra Prism clicks', async () => {
  const { sandbox, state, prismClicks } = loadPwa();
  sandbox.apiFetch = async () => ({ ok: true, prism: false });
  await sandbox.syncStreamSelection();
  assert.equal(state.selectSseVerifyTimer, null);
  for (let i = 0; i < 10; i++) sandbox.renderVersionFooter();
  assert.equal(prismClicks(), 1);
});

test('pre-open WebSocket stalls and later failed upgrades fall back unless encrypted', () => {
  for (const failure of ['timeout', 'close']) {
    for (const encrypted of [false, true]) {
      const { sandbox, state, attempts, fire } = loadPwa();
      sandbox.probeAuthOnStreamError = sandbox.scheduleReconnect = () => {};
      sandbox.openWebSocketStream('', 0, 2, Date.now(), 8000, '', encrypted);
      if (failure === 'timeout') fire(state.sseConnectTimer);
      else state.ws.onclose({ code: 1006 });
      assert.equal(attempts.length, encrypted ? 0 : 1);
      if (!encrypted) assert.equal(attempts[0].forceSse, true);
    }
  }
});

test('a silent stream probes once, and a stuck HTTP probe cannot prevent reconnect', async () => {
  const { sandbox, state, fire, timers, attempts } = loadPwa();
  let requests = 0;
  sandbox.apiFetch = (_: string, { signal }: { signal: AbortSignal }) => {
    requests++;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  sandbox.resetSseLivenessTimer(0);
  assert.equal(timers.get(state.sseLivenessTimer)?.ms, 8000);
  fire(state.sseLivenessTimer);
  await sandbox.verifyQuickResumeLiveness(0);
  assert.equal(requests, 1);
  assert.equal(timers.get(state.quickResumeTimer)?.ms, 2500);
  fire(state.quickResumeTimer);
  await Promise.resolve();
  assert.equal(attempts.length, 1);
});

test('stream traffic cancels an in-flight resume probe without reconnecting', async () => {
  const { sandbox, state, timers, attempts } = loadPwa();
  sandbox.apiFetch = (_: string, { signal }: { signal: AbortSignal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const probe = sandbox.verifyQuickResumeLiveness(0);
  const deadline = state.quickResumeTimer;
  sandbox.resetSseLivenessTimer(0);
  await probe;
  assert.equal(timers.has(deadline), false);
  assert.equal(attempts.length, 0);
});

test('HTTP input timeout preserves the draft, unlocks input and never retries automatically', async () => {
  const { sandbox, state, timers, fire, messages } = loadPwa();
  let sends = 0;
  sandbox.apiFetch = (_: string, { signal }: { signal: AbortSignal }) => {
    sends++;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  state.draftsBySurface.set('s', 'draft');
  const request = sandbox.sendTextDirect('draft');
  assert.equal(state.sendingPrompt, true);
  const deadline = [...timers].find(([, timer]) => timer.ms === 15000);
  assert.ok(deadline);
  fire(deadline[0]);
  assert.equal(await request, false);
  assert.equal(sends, 1);
  assert.equal(state.sendingPrompt, false);
  assert.equal(state.draftsBySurface.get('s'), 'draft');
  assert.match(messages[0], /uncertain/i);
});

test('a late input acknowledgement leaves newer draft edits intact', async () => {
  const { sandbox, state, form } = loadPwa();
  const result = Promise.withResolvers<{ ok: boolean }>();
  sandbox.apiFetch = () => result.promise;
  const input = sandbox.document.getElementById('prompt-input');
  input.value = 'original';
  sandbox.saveCurrentDraft();
  form.dispatchEvent(new Event('submit'));
  assert.equal(state.sendingPrompt, true);
  input.value = 'edited while waiting';
  sandbox.saveCurrentDraft();
  result.resolve({ ok: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(state.sendingPrompt, false);
  assert.equal(input.value, 'edited while waiting');
  assert.equal(state.draftsBySurface.get('s'), input.value);
});

test('Classic inserts complete highlighted output immediately without extra animation frames', () => {
  const { sandbox } = loadPwa();
  const text = 'done 123 完成';
  const html = sandbox.renderSingleTerminalLine(text, false).html;
  sandbox.applyDomSpliceOp({ start: 0, deleteCount: 0, insertLines: [text] });
  const output = sandbox.document.getElementById('terminal-output');
  assert.equal(output.childNodes[0].innerHTML, html);
});

test('geju control follows the displayed permit and consumes it when staging a draft',async()=>{
  const {sandbox,state,messages}=loadPwa();
  let calls=0;
  const sent:Record<string,unknown>[]=[];
  sandbox.apiFetch=async(_url:string,opts:{body:string})=>{
    calls++;
    sent.push(JSON.parse(opts.body));
    return {ok:true};
  };
  state.snapshot.gejuControl=false;
  state.gejuPermit='first';
  assert.equal(await sandbox.sendTextDirect('hello'),false);
  assert.equal(calls,0);
  state.snapshot.gejuControl=true;
  state.gejuPermit=null;
  assert.equal(await sandbox.sendTextDirect('hello'),false);
  assert.equal(calls,0);
  state.gejuPermit='bound';
  assert.equal(await sandbox.sendTextDirect('hello',{force:true,submit:true}),true);
  assert.equal(calls,1);
  assert.deepEqual(sent[0],{workspace:'w',surface:'s',text:'hello',mode:'paste',submit:false,permit:'bound',force:false});
  assert.match(messages.at(-1)!,/staged/i);
  assert.equal(state.gejuPermit,null);
  assert.equal(await sandbox.sendKey('enter'),false);
  assert.equal(await sandbox.sendTextDirect('hello'),false);
  assert.equal(calls,1);
});

test('geju acknowledgements never clear an alert arriving while an older one is in flight',async()=>{
  const {sandbox,state}=loadPwa();
  state.snapshot.gejuControl=true;
  state.snapshot.notifications=[{id:'s.2.5',workspaceRef:'w',isRead:false},{id:'other.2.3',workspaceRef:'other'}];
  const seen:Record<string,unknown>[]=[];
  sandbox.apiFetch=async(_url:string,opts:{body:string})=>{
    seen.push(JSON.parse(opts.body));
    state.snapshot.notifications.push({id:'s.2.6',workspaceRef:'w'});
    return {ok:true};
  };
  await sandbox.acknowledgeObserved('w');
  assert.deepEqual(seen,[{workspace:'w',id:'s.2.5'}]);
  state.snapshot.gejuControl=false;
  await sandbox.acknowledgeObserved('w');
  assert.equal(seen.length,1);
});
