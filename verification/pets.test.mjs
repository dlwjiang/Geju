import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { petSiteVersion, petSourceHash } from '../scripts/pets-wasm.mjs'

const read = file => readFileSync(new URL('../' + file, import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const native = JSON.parse(read('app/Resources/pets/manifest.json'))
const names = Object.keys(native.breeds).sort()
const assets = runInNewContext(read('website/prod/pets.wasm.js').toString(), { window: {} })
const bytes = Buffer.from(assets.wasm, 'base64')
const module = new WebAssembly.Module(bytes)
const version = '?v=' + petSiteVersion()

test('website ships the current Swift engine, manifest and identical pixel art', () => {
  assert.equal(assets.sourceHash, petSourceHash(), 'Rebuild with npm run build:website')
  assert.equal(hash(bytes), assets.sha256)
  const home = read('website/index.html').toString()
  const embed = read('website/prod/embed.html').toString()
  for (const path of ['./prod/embed.html', './app.js']) assert.ok(home.includes('"' + path + version + '"'), path)
  for (const path of ['../pets.js', './mock-host.js', './embed.css']) assert.ok(embed.includes('"' + path + version + '"'), path)
  assert.deepEqual(JSON.parse(read('website/pets/manifest.json')), native)
  assert.equal(assets.cellWidth, native.cellWidth)
  assert.equal(assets.cellHeight, native.cellHeight)
  assert.equal(names.length, assets.files.length)
  for (const [i, breed] of names.entries()) {
    const { file } = native.breeds[breed]
    const sheet = read('app/Resources/pets/' + file)
    assert.ok(sheet.equals(read('website/pets/' + file)), file)
    assert.equal(assets.files[i], file + '?v=' + hash(sheet).slice(0, 12))
  }
  assert.deepEqual(WebAssembly.Module.imports(module).map(x => x.module + '.' + x.name).sort(),
    ['canvas.fill', 'canvas.sleepMark', 'canvas.sprite', 'wasi_snapshot_preview1.random_get'])
})

// Captured desktop demo at 1398 x 726. Rows are the ABI arguments in Bridge.swift.
function daybook(active) {
  const rects = [[258,64,273,303], [258,399,273,302], [533,95,562,259],
    [533,443,272,232], [823,443,272,232], [1113,64,269,611]]
  return {
    size: [1398,726],
    panes: rects.map((rect,i) => [i,...rect,+(active===i),[1,1,3,0,0,2][i]]),
    dividers: [[0,1,256,0,2,726], [1,0,258,366.5,272.59375,2], [2,1,530.59375,34,2,667],
      [3,0,532.59375,379.828125,578.8125,2], [4,1,821,381.828125,2,319.171875], [5,1,1111.40625,34,2,667]],
  }
}

function webFrames(events) {
  const frames = []
  let commands
  const record = kind => (...args) => commands.push([kind, ...args.map(x =>
    Math.trunc(x * 1000 + Math.sign(x) * 0.5) || 0)])
  const { exports: sim } = new WebAssembly.Instance(module, {
    canvas: { sprite: record(0), fill: record(1), sleepMark: record(2) },
    wasi_snapshot_preview1: { random_get(ptr, count) {
      crypto.getRandomValues(new Uint8Array(sim.memory.buffer, ptr, count))
      return 0
    } },
  })
  let interval
  for (const event of events) {
    if (event.seed !== undefined) interval = sim.pets_init(BigInt(event.seed))
    if (event.panes) {
      for (const pane of event.panes) sim.pets_pane(...pane)
      for (const divider of event.dividers || []) sim.pets_divider(...divider)
      sim.pets_layout(event.workspace ?? 1, ...event.size, frames.length * interval)
    }
    if (event.pointer) {
      if (event.pointer.length) sim.pets_move(...event.pointer)
      else sim.pets_leave()
    }
    for (let i = 0; i < event.ticks; i++) {
      sim.pets_step(interval)
      commands = []
      const toy = sim.pets_draw(0)
      if (toy) commands.push([3, toy])
      frames.push(commands)
    }
  }
  return frames
}

const focus = [{ seed: 8, ...daybook(5), ticks: 32 }, { ...daybook(1), ticks: 170 }]

test('focusing the lower shell sends the Sheltie to the adjoining edge, never 334 points up', () => {
  const dog = webFrames(focus).map(commands => {
    const cmd = commands.find(([op, sheet]) => op === 0 && names[sheet / 1000] === 'sheltie')
    const [, , frame, x, y, w, h] = cmd.map(value => value / 1000)
    return { pose: native.breeds.sheltie.frames[frame], x: x + w / 2, feet: y + h }
  })
  assert.equal(dog[32].pose, 'startle')
  assert.ok(dog[32].x < 531 && dog[32].feet >= 696)
  assert.ok(dog.at(-1).x > 533 && Math.abs(dog.at(-1).feet - 675) <= 2)
  assert.ok(dog.every(p => p.feet > 640))
  assert.ok(dog.slice(1).every((p, i) => Math.abs(p.x - dog[i].x) < 10))
})

const grid = {
  size: [1320,800],
  panes: Array.from({length:9}, (_,i) =>
    [i,i%3*440,40+Math.floor(i/3)*245,432,235,+(i===0),i===1 ? 2 : i===2 ? 3 : 0]),
  dividers: [[0,1,434,40,4,720], [1,1,874,40,4,720]],
}
const ledge = width => ({ ...grid, panes: [[0,0,40,432,720,1,0], [1,440,40,width,720,0,2]] })
const stacked = active => ({
  size: [600,700],
  panes: [[0,0,40,600,318,+(active===0),0], [1,0,370,600,318,+(active===1),0]],
})
const climbStack = [{ seed: 1, ...stacked(0), ticks: 1 }, { ...stacked(1), ticks: 300 }, { ...stacked(0), ticks: 300 }]

// The Sheltie can't climb to the upper shelf. Slide an adjacent pane
// within walking distance after it has settled in the lower corner.
const tallStack = (active, gap) => ({
  size: [1200,700],
  panes: [[0,0,40,600,318,+(active===0),0], [1,600+gap,40,410,648,0,0], [2,0,370,600,318,+(active===2),0]],
})
const dogExit = [{ seed: 2, ...tallStack(0, 134), ticks: 1 }, { ...tallStack(2, 134), ticks: 250 },
  { ...tallStack(2, 6), ticks: 180 }]

// A toy can cross its starting point several times between rendered frames.
function shakeToy(breed, ticks) {
  const start = { seed: 7, ...grid, ticks: 1 }
  const sprite = webFrames([start])[0].find(([op, sheet]) => op === 0 && names[sheet / 1000] === breed)
  const [, , , x, y, w, h] = sprite.map(n => n / 1000)
  const face = x + w / 2 + ((x + w / 2) % 440 < 216 ? 23 : -23)
  const toy = offset => [face + offset, y + h - 34]
  return [start, { pointer: toy(0), ticks: 50 },
    ...[7, -7, 7, -7, 0].map(offset => ({ pointer: toy(offset), ticks })),
    { ticks: 100 }, { pointer: [], ticks: 1 }]
}

test('a small jiggle re-engages the toy once without requiring a new hover', () => {
  for (const [breed, ticks, cursor] of [['siberian', 0, 1], ['sheltie', 2, 2]]) {
    const frames = webFrames(shakeToy(breed, ticks))
    const feet = frames.map(commands => {
      const pet = commands.find(([op, sheet]) => op === 0 && names[sheet / 1000] === breed)
      return (pet[4] + pet[6]) / 1000
    })
    assert.ok(frames.slice(1,-1).every(f => f.some(([op, toy]) => op === 3 && toy === cursor)))
    assert.ok(!frames.at(-1).some(([op]) => op === 3))
    const airborne = feet.map(y => y < feet[0] - 10)
    assert.ok(!airborne.slice(0, 51).some(Boolean))
    assert.equal(airborne.filter((up,i) => up && !airborne[i-1]).length, 1)
    assert.ok(!airborne.slice(-40).some(Boolean))
  }
})

// The dog has to cross the seam to share the cat's meal. Send the entire
// gesture between ticks to cover high-frequency mouse and trackpad input.
const dinner = [
  { seed: 1, size: [1050,480], ticks: 1,
    panes: [[0,0,0,260,450,1,0], [1,270,0,360,450,0,0], [2,636,0,364,450,0,0]] },
  ...[567,525,567,525].map(x => ({ pointer: [x,285], ticks: 0 })),
  { ticks: 210 },
]

// Count the full-height ink rectangle once per nugget, excluding its horizontal outline.
const food = frame => frame.filter(([op,,,w,h,r,g,b]) =>
  op === 1 && w === 4000 && h === 6000 && r === 250 && g === 120 && b === 90)
const poses = frame => frame.filter(([op]) => op === 0).map(([,sheet,cel]) =>
  native.breeds[names[sheet / 1000]].frames[cel / 1000])
const cursor = frame => frame.find(([op]) => op === 3)?.[1]

const shareToy = [
  { seed: 1, ...grid, panes: [[0,0,40,432,720,1,0], [1,440,40,565,355,0,2], [2,440,405,565,355,0,3]], ticks: 0 },
  { ...ledge(475), pointer: [676,724], ticks: 24 },
  { pointer: [617,724], ticks: 180 },
]
test('guiding the feather to the Sheltie produces two taps without losing the toy or looping', () => {
  const frames = webFrames(shareToy)
  const contact = frames.map(f => poses(f).filter(p => p === 'paw_reach').length === 2)
  assert.ok(frames.every(f => cursor(f) === 1))
  assert.equal(contact.filter((touch, i) => touch && !contact[i-1]).length, 2)
  assert.ok(frames.slice(-55).every(f => poses(f).every(p => !p.startsWith('paw_'))))
})

const corgiAndTabby = [
  { seed: 1, size: [860,800], ticks: 1, panes: [
    [0,0,40,162,130,0,0], [1,210,40,162,130,0,0], [2,420,40,162,130,0,0],
    [3,440,400,100,360,0,0], [4,544,400,100,360,0,0],
  ] },
  { pointer: [537,724], ticks: 160 },
]
test('the shorter Corgi reaches the tabby throughout both taps across a divider', () => {
  const contact = webFrames(corgiAndTabby).map(frame => {
    const paw = name => frame.find(([op,sheet,cel]) => op === 0 && names[sheet/1000] === name &&
      native.breeds[name].frames[cel/1000] === 'paw_reach')
    const dog = paw('corgi'), cat = paw('tabby')
    if (!dog || !cat) return false
    // In the two 64px cels the tips are 21 and 29px from center. The
    // Corgi's is 5px lower, so it needs to spring up for contact.
    assert.equal(cat[3] - dog[3], 50000)
    assert.equal(cat[4] - dog[4], 5000)
    return true
  })
  assert.equal(contact.filter((touch,i) => touch && !contact[i-1]).length, 2)
})

const shakeJar = [800,750,800,750].map(x => ({ pointer: [x,510], ticks: 0 }))
const fullJar = 3, emptyJar = fullJar + 9, rattle = emptyJar + 1
const refill = [
  { seed: 1, ...ledge(720), ticks: 0 },
  ...Array.from({length:3}, () => [...shakeJar, {ticks: 1}]).flat(),
  {ticks: 37}, ...shakeJar, {ticks: 80},
]
test('the jar empties over repeat drops, rattles at capacity and refills after a meal', () => {
  const frames = webFrames(refill)
  assert.deepEqual(frames.slice(0,3).map(cursor), [fullJar + 3, fullJar + 6, emptyJar])
  assert.equal(cursor(frames[40]), rattle)
  assert.equal(food(frames[39]).length, food(frames[40]).length)
  assert.notDeepEqual(food(frames[39]), food(frames[44]))
  assert.equal(cursor(frames[59]), fullJar + food(frames[59]).length)
  // The jar reverts to the toy shortly after scattering, while refilling as eaten.
  assert.ok([1, 2].includes(cursor(frames.at(-1))), 'jar reverts to toy after scattering stops')
  assert.equal(food(frames.at(-1)).length, 6)
})

test('holding on another pet draws the swap progress ring before switching toys and emitting sparkles', () => {
  let fills = []
  const { exports: sim } = new WebAssembly.Instance(module, {
    canvas: {
      sprite() {},
      sleepMark() {},
      fill(x,y,w,h,r,g,b,a) { fills.push({ x, y, w, h, r, g, b, a }) },
    },
    wasi_snapshot_preview1: { random_get(ptr,n) {
      crypto.getRandomValues(new Uint8Array(sim.memory.buffer,ptr,n))
      return 0
    } },
  })
  const dt = sim.pets_init(1n)
  for (const pane of [[0,0,40,432,720,1,0], [1,440,40,565,355,0,2], [2,440,405,565,355,0,3]]) sim.pets_pane(...pane)
  sim.pets_layout(1, 1015, 760, 0)
  for (const pane of ledge(850).panes) sim.pets_pane(...pane)
  sim.pets_layout(1, 1300, 760, 1)
  const petXs = []
  const { exports: probe } = new WebAssembly.Instance(module, {
    canvas: {
      sprite(sheet, frame, x, y, w) { petXs[sheet] = x + w / 2 },
      sleepMark() {},
      fill() {},
    },
    wasi_snapshot_preview1: { random_get(ptr,n) {
      crypto.getRandomValues(new Uint8Array(probe.memory.buffer,ptr,n))
      return 0
    } },
  })
  probe.pets_init(1n)
  for (const pane of [[0,0,40,432,720,1,0], [1,440,40,565,355,0,2], [2,440,405,565,355,0,3]]) probe.pets_pane(...pane)
  probe.pets_layout(1, 1015, 760, 0)
  for (const pane of ledge(850).panes) probe.pets_pane(...pane)
  probe.pets_layout(1, 1300, 760, 1)
  probe.pets_draw(0)
  const catX = petXs[names.indexOf('siberian')], dogX = petXs[names.indexOf('sheltie')]
  assert.ok(Number.isFinite(catX) && Number.isFinite(dogX))
  // Lock onto the cat first -> feather (1).
  sim.pets_move(catX, 730)
  sim.pets_step(dt)
  assert.equal(sim.pets_draw(0), 1)
  // Hold on the dog -> ring appears mid-hold while cursor stays feather, then swaps to ball (2).
  sim.pets_move(dogX, 730)
  for (let i = 0; i < 12; i++) sim.pets_step(dt)
  fills = []
  assert.equal(sim.pets_draw(0), 1, 'mid-hold must not have swapped yet')
  assert.ok(fills.some(f => f.w === 2 && f.h === 2 && Math.abs(f.r - 0.824) < 0.01 && Math.abs(f.g - 0.965) < 0.01),
    'hold-swap ring should render tennis-green progress pips for incoming dog')
  for (let i = 0; i < 24; i++) sim.pets_step(dt)
  fills = []
  assert.equal(sim.pets_draw(0), 2, 'full hold must swap cursor to ball')
  assert.ok(fills.some(f => f.w === 3 && f.h === 3 && Math.abs(f.g - 1) < 0.05),
    'swap completion should emit sparkle VFX')
})

test('a shake spends exactly the pieces drawn in flight, even with two diners or the pointer gone', () => {
  let pieces
  const { exports: sim } = new WebAssembly.Instance(module, {
    canvas: { sprite() {}, sleepMark() {}, fill(x,y,w,h,r,g,b) {
      if (w === 4 && h === 6 && r === 0.25 && g === 0.12 && b === 0.09) pieces++
    } },
    wasi_snapshot_preview1: { random_get(ptr,n) {
      crypto.getRandomValues(new Uint8Array(sim.memory.buffer,ptr,n))
      return 0
    } },
  })
  for (const [layout, moves, expected] of [[ledge(720),shakeJar,3],[dinner[0],dinner.slice(1,5),6]]) {
    const dt = sim.pets_init(1n)
    layout.panes.forEach(pane => sim.pets_pane(...pane))
    sim.pets_layout(1,...layout.size,0)
    sim.pets_step(dt)
    assert.equal(sim.pets_kibble(),9)
    for (const move of moves.slice(0,-1)) sim.pets_move(...move.pointer)
    assert.equal(sim.pets_draw(0),fullJar,'the return stroke shows all nine before the first pour')
    for (let i=0; i<3; i++) assert.equal(sim.pets_serving(...moves.at(-1).pointer),expected)
    assert.equal(sim.pets_serving(20,80),0,'active panes cannot serve a portion')
    assert.equal(sim.pets_kibble(),9)
    assert.equal(sim.pets_move(...moves.at(-1).pointer),fullJar+expected)
    assert.equal(sim.pets_kibble(),9-expected)
    sim.pets_leave()
    for (let i=0; i<6; i++) sim.pets_step(dt)
    pieces=0
    assert.equal(sim.pets_draw(0),0)
    assert.equal(pieces,expected)
    assert.equal(pieces+sim.pets_kibble(),9)
    if (expected===6) {
      for (let i=0; i<180 && sim.pets_kibble()<5; i++) sim.pets_step(dt)
      for (const move of moves.slice(0,-1)) sim.pets_move(...move.pointer)
      pieces=0
      assert.equal(sim.pets_draw(0),emptyJar-5)
      assert.equal(pieces,4)
      assert.equal(sim.pets_kibble(),5)
      sim.pets_leave()
    }
    for (let i=0; i<360; i++) sim.pets_step(dt)
    assert.equal(sim.pets_kibble(),9)
  }
})

test('shaking after a single bite releases only the one piece back in the jar', () => {
  const {exports:sim} = new WebAssembly.Instance(module, {
    canvas: {sprite() {}, sleepMark() {}, fill() {}},
    wasi_snapshot_preview1: {random_get(ptr,n) {
      crypto.getRandomValues(new Uint8Array(sim.memory.buffer,ptr,n))
      return 0
    }},
  })
  const dt = sim.pets_init(1n)
  const layout = ledge(720)
  layout.panes.forEach(pane => sim.pets_pane(...pane))
  sim.pets_layout(1,...layout.size,0)
  const shake = () => shakeJar.map(move => sim.pets_move(...move.pointer)).at(-1)
  for (const n of [6,3,0]) assert.equal(shake(),emptyJar-n)
  for (let i=0; i<12; i++) assert.equal(shake(),rattle)
  assert.equal(sim.pets_kibble(),0)
  for (let i=0; i<200 && sim.pets_kibble()===0; i++) sim.pets_step(dt)
  assert.equal(sim.pets_kibble(),1)
  assert.equal(sim.pets_serving(...shakeJar.at(-1).pointer),1)
  assert.equal(shake(),emptyJar)
  assert.equal(sim.pets_kibble(),0)
  for (let i=0; i<540; i++) sim.pets_step(dt)
  assert.equal(sim.pets_kibble(),9)
})

test('a horizontal shake drops kibble, both pets come to eat and play resumes without another startle', () => {
  const frames = webFrames(dinner).slice(1)
  assert.equal(cursor(frames[0]), fullJar + 6)
  assert.ok(food(frames[0]).some(([,x,y]) => Math.abs(x/1000-525) < 5 && y/1000 < 300))
  const settled = food(frames[45])
  assert.ok(settled.length > 0 && settled.every(([, ,y,,h]) => y >= 440000 && y + h <= 450000))
  // Base kibble nuggets sit flush on the floor (y + h === 450000) with contact shadows at y === 449000.
  assert.ok(settled.some(([, ,y,,h]) => y + h === 450000), 'base kibble nuggets must sit flush on floor')
  assert.ok(frames[45].some(([op,,y,w,h,r,g,b]) => op === 1 && y === 449000 && h === 1000 && w <= 6000 && r === 0 && g === 0 && b === 0),
    'settled kibble must cast grounded floor contact shadows')
  // Once all piles are down to base pieces (<= 2 total nuggets left after settle),
  // every remaining nugget must sit flush on the floor with nothing hovering.
  const partial = frames.slice(46).find(f => food(f).length > 0 && food(f).length <= 2)
  assert.ok(partial, 'expected a settled frame with 1–2 base nuggets remaining')
  assert.ok(food(partial).every(([, ,y,,h]) => y + h === 450000), 'remaining kibble after top bite must sit flush on floor')
  assert.ok(frames.some(frame => poses(frame).filter(p => p === 'sniff').length === 2))
  assert.ok(frames.some(frame => food(frame).length > 0 && food(frame).length < settled.length))
  assert.ok(frames.every(frame => poses(frame).length === 2))
  assert.ok(frames.slice(-45).every(frame => !food(frame).length && !poses(frame).includes('startle')))
  assert.ok([1,2].includes(cursor(frames.at(-1))))
})

test('leftovers fade on an isolated ledge but a long run never costs a pet its meal', () => {
  function shake(layout, x) {
    return webFrames([{ ...layout, ticks: 1 },
      ...[42,0,42,0].map(dx => ({ pointer: [x+dx,284], ticks: 0 })),
      { pointer: [], ticks: 1000 }])
  }
  // A seventh shelf is out of reach of all six pets.
  const empty = shake({ seed: 1, size: [6300,480],
    panes: Array.from({length: 8}, (_,i) => [i,i*800,0,244,430,+(i===0),0]) }, 5690)
  assert.ok(food(empty[550]).length > 0 && !food(empty[650]).length)
  const wide = shake({ seed: 3, size: [3300,480],
    panes: [[0,0,0,260,450,1,0], [1,270,0,3000,450,0,0]] }, 3180)
  const serving = food(wide[650]).length
  assert.ok(serving > 0 && wide.slice(650).some(f => food(f).length > 0 && food(f).length < serving))
  assert.equal(food(wide.at(-1)).length, 0)
})

test('a cat stays visible while climbing in both directions on an undivided side', () => {
  const frames = webFrames(climbStack).map(commands => {
    const sprites = commands.filter(([op]) => op === 0)
    assert.equal(sprites.length, 1)
    const [, sheet, frame, x, y, w, h, , , , clip] = sprites[0].map(value => value / 1000)
    assert.equal(names[sheet], 'siberian')
    assert.ok(x >= 0 && x + w <= 600 && y + h <= 690, 'sprite ran out of bounds')
    assert.equal(clip, 0)
    return { pose: native.breeds.siberian.frames[frame], x: x + w / 2, feet: y + h }
  })
  assert.ok(frames.slice(0,301).some(f => f.pose.startsWith('sprint_')))
  assert.ok(frames.slice(1).every((f, i) => Math.hypot(f.x - frames[i].x, f.feet - frames[i].feet) < 10))
  for (const [start, end, y] of [[0, 300, 358], [300, 600, 688]]) {
    const climb = frames.slice(start, end).filter(f => f.pose.startsWith('climb_'))
    assert.ok(climb.length > 60 && climb.every(f => f.x === 34 || f.x === 566))
    assert.ok((climb.at(-1).feet - climb[0].feet) * (start ? 1 : -1) > 275)
    assert.ok(Math.abs(frames[end].feet - y) <= 2)
  }
})

test('a blocked dog waits in view and takes a new opening without another focus change', () => {
  const dog = webFrames(dogExit).map(commands => {
    const cmd = commands.find(([op, sheet]) => op === 0 && names[sheet / 1000] === 'sheltie')
    assert.ok(cmd, 'the dog disappeared')
    const [, , frame, x, y, w, h, , , , clip] = cmd.map(value => value / 1000)
    assert.equal(clip, 0)
    assert.ok(y + h >= 675 && y + h <= 690)
    return { pose: native.breeds.sheltie.frames[frame], x: x + w / 2 }
  })
  assert.ok(dog.slice(80,251).every(f => f.pose.startsWith('lie_') && f.x === 566))
  assert.ok(dog.slice(1).every((f, i) => Math.abs(f.x - dog[i].x) < 10))
  assert.ok(dog.at(-1).x > 606)
})

test('both species use all four walk cels, paw gestures, and only cats climb', () => {
  const seen = { cat: new Set(), dog: new Set() }
  const frames = webFrames([{ seed: 3, ...grid, ticks: 0 }, { ...ledge(475), ticks: 360 },
    { seed: 1, ...daybook(5), ticks: 2700 }])
  for (const commands of frames) for (const [op, sheet, frame] of commands) {
    if (op !== 0) continue
    const art = native.breeds[names[sheet / 1000]]
    seen[art.kind].add(art.frames[frame / 1000])
  }
  for (const poses of Object.values(seen)) {
    for (const name of ['walk_a','walk_b','walk_c','walk_d','paw_lift','paw_reach','paw_flick']) {
      assert.ok(poses.has(name), 'Missing ' + name)
    }
  }
  assert.ok(seen.cat.has('climb_a') && seen.cat.has('climb_b'))
  assert.ok(!seen.dog.has('climb_a') && !seen.dog.has('climb_b'))
})

test('WebAssembly and the Mac produce identical draw commands across the same visits, play and layouts',
  { skip: process.platform !== 'darwin' }, t => {
    mkdirSync('.build/swift-cache', { recursive: true })
    const dir = mkdtempSync('.build/pet-frames-')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const fixture = join(dir, 'replay')
    execFileSync('swiftc', ['-swift-version','5','-module-cache-path','.build/swift-cache','-parse-as-library',
      'app/Shared/PetSimulation.swift','app/Shared/PetDrawing.swift','app/Shared/PetCursor.swift',
      'verification/PetFrames.swift','-o',fixture])
    const events = [
      ...focus,
      ...climbStack, ...dogExit, ...dinner, ...shareToy, ...corgiAndTabby, ...refill,
      ...shakeToy('siberian', 0), ...shakeToy('sheltie', 2),
      ...[0,2,4,3,5,1,0,3].map(active => ({ ...daybook(active), ticks: 225 })),
      { seed: 3, ...grid, ticks: 0 }, { ...ledge(475), ticks: 360 },
      { ...ledge(167), ticks: 55 }, { ...ledge(850), ticks: 180 },
      { seed: 1, ...ledge(720), pointer: [780,711], ticks: 120 },
      { pointer: [935,691], ticks: 120 }, { pointer: [], ticks: 12 },
      { ...daybook(0), workspace: 2, ticks: 25 }, { ...ledge(720), ticks: 55 },
      { ...grid, panes: [[0,0,40,1260,720,1,0]], ticks: 120 },
      { seed: 1, ...daybook(5), ticks: 2700 },
    ]
    const reference = JSON.parse(execFileSync(fixture, [], { input: JSON.stringify(events), maxBuffer: 16 << 20 }))
    const actual = webFrames(events)
    assert.equal(actual.length, reference.length)
    for (const [tick, commands] of actual.entries()) assert.deepEqual(commands, reference[tick], 'tick ' + tick)
  })

// Exercise the actual adapter and Wasm in a small offline DOM. The two
// transport paths run the same generated script without fetching local JSON.
for (const base of ['file:///demo/', 'https://example.invalid/']) {
  test('browser host preserves residents and input continuity over ' + new URL(base).protocol, async () => {
    const window = new EventTarget(), motion = new EventTarget(), root = new EventTarget()
    const document = new EventTarget()
    const raf = new Map(), images = [], sprites = [], glass = [], highlights = []
    let time = 5000, id = 0, translateY = 0
    const ctx = {
      setTransform() {}, save() {}, restore() { translateY = 0 }, translate(x, y) { translateY = y }, scale() {},
      beginPath() {}, rect() {}, clip() {}, fillText() {},
      fillRect() {
        if (raster >= rattle) return
        if (this.fillStyle === `rgba(237,199,152,${38/255})`) glass[raster] = (glass[raster] || 0) + 1
        if (this.fillStyle === 'rgba(255,217,133,1)') highlights[raster] = (highlights[raster] || 0) + 1
      },
      clearRect() { sprites.length = 0 },
      drawImage(image, sx, sy, sw, sh, x, y, w, h) {
        const name = image.src.pathname.split('/').pop().slice(0, -4)
        sprites.push([name, native.breeds[name].frames[sx / native.cellWidth], translateY + y + h])
      },
    }
    let raster = 0
    const canvas = { getContext: () => ctx, toDataURL() {
      assert.equal(this.width, 23)
      assert.equal(this.height, 23)
      return 'data:image/png,' + ++raster
    } }
    const terminals = { style: {} }
    window.matchMedia = () => motion
    window.devicePixelRatio = 2
    document.documentElement = root
    document.currentScript = { src: base + 'pets.js' + version }
    document.createElement = tag => { assert.equal(tag, 'script'); return {} }
    document.head = { appendChild(script) {
      assert.equal(script.src.href, base + 'prod/pets.wasm.js' + version)
      window.gejuPetAssets = assets
      script.onload()
    } }
    runInNewContext(read('website/pets.js').toString(), {
      window, document, URL, crypto, atob, innerWidth: 1398, innerHeight: 726,
      Date: class extends Date { static now() { return Date.UTC(2001,0,1) + 8 } },
      performance: { now: () => time },
      requestAnimationFrame(cb) { raf.set(++id, cb); return id },
      cancelAnimationFrame(key) { raf.delete(key) },
      Image: class { async decode() {
        images.push(this.src.href)
        if (this.src.protocol === 'https:' && this.src.pathname.endsWith('/tabby.png') &&
            !this.src.searchParams.has('retry')) throw new Error('connection reset')
      } },
      console: { error: (...args) => assert.fail(args.join(' ')) },
    })
    const host = new window.WorkspacePetsEngine(canvas, terminals)
    const layout = daybook(5)
    const msg = {
      width: 1398, height: 726, compact: false,
      frames: layout.panes.map(([key,x,y,w,h]) => ({ key: String(key),x,y,w,h })).reverse(),
      handles: layout.dividers.map(([key,vertical,x,y,w,h]) => ({ id:String(key),axis:vertical?'x':'y',x,y,w,h })),
    }
    const space = {
      id: 'daybook', active: '5',
      panes: layout.panes.map(([i]) => ({ id: String(i), agent: i < 2 ? 'shell' : 'codex',
        status: i === 5 ? 'running' : 'ready', attention: i === 2, attentionReason: i === 2 ? 'result' : '' })),
      tree: { children: layout.panes.map(([i]) => ({key:'leaf-' + i, tabs:[String(i)], tab:0})) },
    }
    host.receiveFrames(space, msg)
    host.sync(space, true)
    const move = (clientX, clientY, buttons = 0, pointerType = 'mouse') =>
      window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX, clientY, buttons, pointerType }))
    move(468, 334)
    await host.ready
    assert.equal(canvas.width, 2796)
    assert.equal(ctx.imageSmoothingEnabled, false)
    const expectedImages = Array.from(assets.files, file => base + 'pets/' + file)
    if (base.startsWith('https:')) expectedImages.push(expectedImages.find(url => url.includes('/tabby.png')) + '&retry=1')
    assert.deepEqual(images, expectedImages)
    assert.equal(sprites.length, 5)
    assert.equal(host.layout.dividers.length, 6)
    assert.deepEqual(Array.from(host.layout.panes, p => p.status), [1,1,3,0,0,2])
    const advance = () => {
      assert.equal(raf.size, 1)
      const [key, cb] = raf.entries().next().value
      raf.delete(key)
      cb(time += 23)
    }
    assert.equal(raster, rattle, 'rasterize each play and feeding cursor exactly once')
    for (let id = fullJar; id <= emptyJar; id++) {
      assert.equal(highlights[id-1] || 0, emptyJar-id)
      if (id > fullJar) assert.ok(glass[id-1] > glass[id-2], 'each missing piece exposes more glass')
    }
    assert.equal(highlights[rattle-1] || 0, 0)
    advance()
    assert.ok(sprites.some(([breed, pose]) => breed === 'siberian' && pose === 'startle'))
    assert.equal(terminals.style.cursor, 'url("data:image/png,1") 11 11, text')
    move(460, 91)
    for (let i=0; i<16; i++) advance()
    assert.equal(host.cursor, 1, 'hold the same toy throughout the visit')
    window.dispatchEvent(new Event('pointerdown'))
    assert.equal(terminals.style.cursor, '', 'reset on press, without waiting for a click or tick')
    move(468, 334, 1)
    advance()
    assert.equal(host.cursor, 0, 'selection must not reattach the toy')
    move(468, 334, 0, 'touch')
    advance()
    assert.equal(host.cursor, 0)
    move(350, 663)
    advance()
    assert.equal(terminals.style.cursor, 'url("data:image/png,2") 11 11, text')
    window.dispatchEvent(new Event('blur'))
    assert.equal(host.cursor, 0)
    move(350, 663)
    advance()
    assert.equal(host.cursor, 2)
    root.dispatchEvent(new Event('pointerleave'))
    assert.equal(terminals.style.cursor, '')
    advance()
    assert.ok(!sprites.some(([,pose]) => pose === 'startle'))

    // Replace the selected terminal within a group without moving its pet.
    const previous = structuredClone(sprites)
    space.panes.push({ ...space.panes[0], id:'replacement' })
    space.tree.children[0].tabs.push('replacement')
    space.tree.children[0].tab = 1
    host.sync(space, true)
    msg.frames.at(-1).key = 'replacement'
    host.receiveFrames(space, msg)
    host.sync(space, true)
    assert.deepEqual(sprites, previous)
    assert.equal(host.layout.panes[0].id, 'leaf-0')

    // Zoom/compact and stale incomplete measurements must leave the world intact.
    for (const alternate of [{ ...msg, compact:true }, { ...msg, frames:msg.frames.slice(1) }]) {
      host.receiveFrames(space, alternate)
      host.sync(space, true)
      assert.ok(canvas.hidden && !raf.size)
      host.receiveFrames(space, msg)
      host.sync(space, true)
      assert.ok(!canvas.hidden && raf.size === 1)
      assert.deepEqual(sprites, previous)
    }
    move(350, 663)
    advance()
    assert.equal(host.cursor, 2)
    motion.matches = true
    motion.dispatchEvent(new Event('change'))
    assert.ok(!canvas.hidden && !raf.size)
    assert.equal(host.cursor, 0)
    space.active = '1'
    host.sync(space, true)
    assert.equal(sprites.length, 5)
    assert.ok(sprites.some(([breed, pose, feet]) => breed === 'sheltie' && pose === 'sit' && Math.abs(feet - 675) <= 2),
      'reduced motion uses the adjoining shelf without losing the dog ' + JSON.stringify(sprites))
    motion.matches = false
    motion.dispatchEvent(new Event('change'))
    assert.equal(raf.size, 1)
    move(350, 663)
    for (let i=0; i<10; i++) advance()
    assert.equal(host.cursor, 0, 'the active terminal stays in work mode')
    host.sync(space, false)
    assert.ok(canvas.hidden && !raf.size)
    assert.equal(raster, rattle)

    // A two-row split needs no vertical handle for a cat to climb.
    const split = { ...space, id: 'stack', active: '0',
      tree: { children: [{ key: 'top', tabs: ['0'], tab: 0 }, { key: 'bottom', tabs: ['1'], tab: 0 }] } }
    host.receiveFrames(split, { width: 600, height: 700,
      frames: stacked(0).panes.map(([i,x,y,w,h]) => ({ key: String(i), x, y, w, h })) })
    host.sync(split, true)
    advance()
    for (const x of [330,380,330,380]) move(x, 550, 1)
    assert.equal(host.cursor, 0, 'a selection drag cannot feed pets')
    for (const x of [330,380,330,380]) move(x, 550)
    assert.equal(terminals.style.cursor, 'url("data:image/png,6") 11 11, text')
    window.dispatchEvent(new Event('pointerdown'))
    assert.equal(terminals.style.cursor, '')
    for (const active of ['1','0']) {
      split.active = active
      host.sync(split, true)
      let climbed = false
      for (let i = 0; i < 300; i++) {
        advance()
        assert.ok(!canvas.hidden && host.running && sprites.length === 1 && sprites[0][0] === 'siberian')
        if (sprites[0][1].startsWith('climb_')) climbed = true
      }
      assert.ok(climbed && Math.abs(sprites[0][2] - (active === '1' ? 358 : 688)) <= 2)
    }
    host.sync(split, false)

    // Simulate a cached engine that predates pets_cursor, then a browser
    // that allows drawing but rejects cursor image readback.
    for (const old of [true, false]) {
      const warnings = []
      canvas.toDataURL = () => { throw new Error('readback blocked') }
      const api = { compile: WebAssembly.compile, async instantiate(...args) {
        const { exports } = await WebAssembly.instantiate(...args)
        if (!old) return { exports }
        return { exports: { ...exports, pets_cursor: undefined, pets_draw(still) { exports.pets_draw(still) } } }
      } }
      const degraded = new EventTarget()
      Object.assign(degraded, { matchMedia: () => motion, gejuPetAssets: assets })
      runInNewContext(read('website/pets.js').toString(), {
        window: degraded, document, URL, crypto, atob, innerWidth: 1398, innerHeight: 726,
        WebAssembly: api, performance: { now: () => time },
        requestAnimationFrame(cb) { raf.set(++id, cb); return id },
        cancelAnimationFrame(key) { raf.delete(key) },
        Image: class { async decode() {} },
        console: { error: (...args) => assert.fail(args.join(' ')), warn: msg => warnings.push(msg) },
      })
      const retry = new degraded.WorkspacePetsEngine(canvas, terminals)
      retry.receiveFrames(space, msg)
      retry.sync(space, true)
      degraded.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 468, clientY: 334 }))
      degraded.dispatchEvent(new Event('pointerdown'))
      await retry.ready
      advance()
      assert.ok(!canvas.hidden && retry.running && sprites.length === 5)
      assert.ok(!sprites.some(([,pose]) => pose === 'startle'))
      assert.equal(warnings.length, old ? 0 : 1)
      retry.sync(space, false)
    }
  })
}
