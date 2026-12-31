import assert from 'node:assert/strict'
import test from 'node:test'
import { buildUserMessage, codexSummary, normalizePayload, normalizeRollupPayload, parseAgyOutput, pickCodexModel, ROLLUP_SCHEMA, validRequest } from '../src/turn-summary.ts'

test('pickCodexModel prefers fastest lightweight tier and lowest effort', () => {
  const models = [
    { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', isDefault: true, supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', supportedReasoningEfforts: ['low', 'medium', 'high'] },
    { id: 'gpt-6.2-luna', model: 'gpt-6.2-luna', supportedReasoningEfforts: [{ reasoningEffort: 'none' }, { reasoningEffort: 'low' }] }
  ]
  assert.deepEqual(pickCodexModel(models), { model: 'gpt-6.2-luna', effort: 'none' })

  const miniOnly = [
    { id: 'gpt-5.4', model: 'gpt-5.4', isDefault: true, supportedReasoningEfforts: ['low', 'medium'] },
    { id: 'gpt-5.4-mini', model: 'gpt-5.4-mini', supportedReasoningEfforts: ['minimal', 'low', 'medium'] }
  ]
  assert.deepEqual(pickCodexModel(miniOnly), { model: 'gpt-5.4-mini', effort: 'minimal' })

  // Explicit user override matches by substring or passes clean slug through.
  assert.deepEqual(pickCodexModel(models, 'sol'), { model: 'gpt-6.2-sol', effort: 'low' })
  assert.deepEqual(pickCodexModel(models, 'custom-fast-1'), { model: 'custom-fast-1', effort: 'low' })
})

test('codexSummary runs ephemeral thread/turn with auto-picked fast model and strict schema', () => {
  const sent: Record<string, unknown>[] = []
  let out: unknown = null
  const run = codexSummary(pkt => sent.push(pkt), res => { out = res })

  run.input(Buffer.from(JSON.stringify({
    provider: 'codex',
    model: '',
    currentTitle: 'Combine videos into Yubai trailer',
    prompt: 'can u audit recurring tasks w astra across core, web, and cloudkit?',
    reply: 'Running an architecture audit with Astra across @yubai/core, Web, and Apple/CloudKit to lock down spawn-on-check vs lazy-projection.'
  }) + '\n'))

  assert.equal(sent[0].method, 'initialize')
  run.receive(Buffer.from(JSON.stringify({ id: 1, result: {} }) + '\n'))
  assert.equal(sent[1].method, 'initialized')
  assert.equal(sent[2].method, 'account/read')

  run.receive(Buffer.from(JSON.stringify({ id: 2, result: { account: { type: 'chatgpt' } } }) + '\n'))
  assert.equal(sent[3].method, 'model/list')

  run.receive(Buffer.from(JSON.stringify({
    id: 3,
    result: {
      data: [
        { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', isDefault: true, supportedReasoningEfforts: ['low', 'high'] },
        { id: 'gpt-5.4-mini', model: 'gpt-5.4-mini', supportedReasoningEfforts: ['minimal', 'low'] }
      ]
    }
  }) + '\n'))

  assert.equal(sent[4].method, 'thread/start')
  const threadParams = sent[4].params as Record<string, unknown>
  assert.equal(threadParams.ephemeral, true)
  assert.equal(threadParams.model, 'gpt-5.4-mini')
  assert.equal(threadParams.sandbox, 'read-only')

  run.receive(Buffer.from(JSON.stringify({
    id: 4,
    result: {
      isolatedDynamicTools: true,
      modelProvider: 'openai',
      instructionSources: [],
      thread: { id: 'th-1', ephemeral: true, environments: [], turns: [] }
    }
  }) + '\n'))

  assert.equal(sent[5].method, 'turn/start')
  const turnParams = sent[5].params as Record<string, unknown>
  assert.equal(turnParams.effort, 'minimal')
  assert.ok(turnParams.outputSchema)

  run.receive(Buffer.from(JSON.stringify({ id: 5, result: { turn: { id: 'tu-1', status: 'inProgress' } } }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({
    method: 'item/completed',
    params: {
      threadId: 'th-1',
      turnId: 'tu-1',
      item: {
        type: 'agentMessage',
        phase: 'final_answer',
        text: JSON.stringify({
          title: 'Audit Yubai recurring tasks',
          topicShifted: true,
          summary: 'Auditing spawn-on-check vs lazy-projection with Astra',
          brief: 'Auditing recurring task scheduling across @yubai/core, Web, and CloudKit with Astra. Comparing spawn-on-check against lazy projection to finalize the migration design.',
          memory: 'Auditing recurring task architecture across @yubai/core, Web, and CloudKit with Astra.'
        })
      }
    }
  }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({
    method: 'turn/completed',
    params: { threadId: 'th-1', turn: { id: 'tu-1', status: 'completed' } }
  }) + '\n'))

  assert.deepEqual(out, {
    title: 'Audit Yubai recurring tasks',
    topicShifted: true,
    summary: 'Auditing spawn-on-check vs lazy-projection with Astra',
    brief: 'Auditing recurring task scheduling across @yubai/core, Web, and CloudKit with Astra. Comparing spawn-on-check against lazy projection to finalize the migration design.',
    memory: 'Auditing recurring task architecture across @yubai/core, Web, and CloudKit with Astra.',
    model: 'gpt-5.4-mini'
  })
})

test('parseAgyOutput handles envelope JSON, fenced JSON strings, and rejects invalid shapes', () => {
  const envelope = JSON.stringify({
    model: 'gemini-flash-lite',
    result: '```json\n{"title":"Fix PathResolver arrows","topicShifted":true,"summary":"Parsed a->b arrows before > token split","brief":"Fixed PathResolver so arrow notation like a->b is parsed before delimiter splitting. Finder reveal now handles arrow-formatted CLI paths cleanly.","memory":"Fixed PathResolver arrow extraction before delimiter scan."}\n```'
  })
  assert.deepEqual(parseAgyOutput(envelope), {
    title: 'Fix PathResolver arrows',
    topicShifted: true,
    summary: 'Parsed a->b arrows before > token split',
    brief: 'Fixed PathResolver so arrow notation like a->b is parsed before delimiter splitting. Finder reveal now handles arrow-formatted CLI paths cleanly.',
    memory: 'Fixed PathResolver arrow extraction before delimiter scan.',
    model: 'gemini-flash-lite'
  })

  assert.equal(parseAgyOutput('not json at all'), null)
  assert.equal(normalizePayload({ title: 'Only title', topicShifted: true }), null)

  // Trivial turns return empty string (or null normalized to "") for memory so core can drop/pop the provisional leaf.
  // Missing brief falls back cleanly to summary; non-string brief is rejected.
  assert.deepEqual(normalizePayload({
    title: 'Check git status',
    topicShifted: false,
    summary: 'Confirmed clean working tree',
    memory: ''
  }), {
    title: 'Check git status',
    topicShifted: false,
    summary: 'Confirmed clean working tree',
    brief: 'Confirmed clean working tree',
    memory: ''
  })
  assert.deepEqual(normalizePayload({
    title: 'Check git status',
    topicShifted: false,
    summary: 'Confirmed clean working tree',
    memory: null
  }), {
    title: 'Check git status',
    topicShifted: false,
    summary: 'Confirmed clean working tree',
    brief: 'Confirmed clean working tree',
    memory: ''
  })
  assert.equal(normalizePayload({
    title: 'Bad memory type',
    topicShifted: false,
    summary: 'Summary',
    memory: 42
  }), null)
  assert.equal(normalizePayload({
    title: 'Bad brief type',
    topicShifted: false,
    summary: 'Summary',
    brief: 99,
    memory: ''
  }), null)
})

test('rollup mode validates requests, runs codexSummary with ROLLUP_SCHEMA, and parses AgY output', () => {
  assert.equal(validRequest({
    mode: 'rollup',
    provider: 'codex',
    level: 2,
    lo: 0,
    hi: 3,
    left: 'Implemented path resolver and Finder reveal.',
    right: 'Added auto-summarizer CLI worker and settings UI.'
  }), true)
  assert.equal(validRequest({ mode: 'rollup', provider: 'codex', level: 0, lo: 0, hi: 0, left: 'a', right: 'b' }), false)

  const sent: Record<string, unknown>[] = []
  let out: unknown = null
  const run = codexSummary(pkt => sent.push(pkt), res => { out = res })
  run.input(Buffer.from(JSON.stringify({
    mode: 'rollup',
    provider: 'codex',
    model: 'luna',
    level: 1,
    lo: 4,
    hi: 5,
    left: 'Added PathResolver for Finder reveal across CLI formats.',
    right: 'Wired headless Codex/AgY turn summarizer into ChiefMem.'
  }) + '\n'))

  run.receive(Buffer.from(JSON.stringify({ id: 1, result: {} }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({ id: 2, result: { account: { type: 'chatgpt' } } }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({
    id: 3,
    result: {
      data: [{ id: 'gpt-6.2-luna', model: 'gpt-6.2-luna', supportedReasoningEfforts: ['none', 'low'] }]
    }
  }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({
    id: 4,
    result: {
      isolatedDynamicTools: true,
      modelProvider: 'openai',
      instructionSources: [],
      thread: { id: 'th-r1', ephemeral: true, environments: [], turns: [] }
    }
  }) + '\n'))

  const turnParams = sent[5].params as Record<string, unknown>
  assert.deepEqual(turnParams.outputSchema, ROLLUP_SCHEMA)
  run.receive(Buffer.from(JSON.stringify({ id: 5, result: { turn: { id: 'tu-r1', status: 'inProgress' } } }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({
    method: 'item/completed',
    params: {
      threadId: 'th-r1',
      turnId: 'tu-r1',
      item: {
        type: 'agentMessage',
        phase: 'final_answer',
        text: JSON.stringify({
          summary: 'Added robust PathResolver for Finder reveal and wired headless Codex/AgY turn summarization into ChiefMem.'
        })
      }
    }
  }) + '\n'))
  run.receive(Buffer.from(JSON.stringify({
    method: 'turn/completed',
    params: { threadId: 'th-r1', turn: { id: 'tu-r1', status: 'completed' } }
  }) + '\n'))

  assert.deepEqual(out, {
    summary: 'Added robust PathResolver for Finder reveal and wired headless Codex/AgY turn summarization into ChiefMem.',
    model: 'gpt-6.2-luna'
  })

  const agyOut = parseAgyOutput(JSON.stringify({
    model: 'gemini-flash',
    result: '{"summary":"Synthesized parent block across 4 turns."}'
  }), undefined, 'rollup')
  assert.deepEqual(agyOut, {
    summary: 'Synthesized parent block across 4 turns.',
    model: 'gemini-flash'
  })
  assert.equal(normalizeRollupPayload({ summary: '' }), null)
})

test('buildUserMessage preserves head and tail of long replies instead of clipping tail', () => {
  const longReply = 'HEAD_CONTEXT: audited database migration plan. ' +
    'middle analysis segment '.repeat(350) +
    'TAIL_OUTCOME: updated core/src/memory.ts and verified all checks pass.'
  const msg = buildUserMessage({
    provider: 'codex',
    currentTitle: 'Memory audit',
    previousBrief: 'Reviewed SQLite schema and identified dyadic rollup race.',
    prompt: 'check migration',
    reply: longReply
  })
  assert.ok(msg.includes('previous_brief: Reviewed SQLite schema and identified dyadic rollup race.'))
  assert.ok(msg.includes('HEAD_CONTEXT: audited database migration plan.'))
  assert.ok(msg.includes(' […] '))
  assert.ok(msg.includes('TAIL_OUTCOME: updated core/src/memory.ts and verified all checks pass.'))
})
