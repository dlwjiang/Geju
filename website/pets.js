// Browser host for the same Swift PetSimulation and PetDrawing as the Mac app.
// Only the main workspace loads the module. The memory and timeline embeds skip it.
(() => {
  const host = new URL(document.currentScript.src);
  const moduleURL = new URL('prod/pets.wasm.js', host);
  // The embed, adapter and Swift exports share a build version. An older
  // cached embed may still reference pets.js without a query string.
  moduleURL.search = host.search || '?v=cursor';

  async function loadSheet(file) {
    const url = new URL('pets/' + file, host);
    for (let attempt = 0; ; attempt++) {
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        return image;
      } catch (error) {
        // A reset during the initial burst of requests can leave a broken
        // image in the browser cache. Give only that sheet one fresh request.
        if (attempt === 0 && (url.protocol === 'http:' || url.protocol === 'https:')) {
          url.searchParams.set('retry', '1');
          continue;
        }
        console.warn('Workspace pet sheet unavailable', file, error);
        return null;
      }
    }
  }

  async function loadAssets() {
    if (!window.gejuPetAssets) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = moduleURL;
        script.onload = resolve;
        script.onerror = () => reject(new Error('Could not load the Swift pet module'));
        document.head.appendChild(script);
      });
    }
    const { wasm, files, cellWidth, cellHeight } = window.gejuPetAssets;
    const bytes = Uint8Array.from(atob(wasm), c => c.charCodeAt(0));
    const [module, images] = await Promise.all([
      WebAssembly.compile(bytes),
      Promise.all(files.map(loadSheet)),
    ]);
    return { module, images, cellWidth, cellHeight };
  }

  // These are drawing primitives. The Swift renderer supplies final positions,
  // clips, mirrored anchors, selected frames, stacking, shadows and emotes.
  function drawingTarget(ctx, { images, cellWidth, cellHeight }) {
    return {
      sprite(sheet, frame, x, y, w, h, flipped, clipX, clipY, clipW, clipH) {
        if (!images[sheet]) return;
        ctx.save();
        if (clipW > 0) {
          ctx.beginPath();
          ctx.rect(clipX, clipY, clipW, clipH);
          ctx.clip();
        }
        if (flipped) {
          ctx.translate(x + w, y);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(images[sheet], frame * cellWidth, 0, cellWidth, cellHeight,
          flipped ? 0 : x, flipped ? 0 : y, w, h);
        ctx.restore();
      },
      fill(x, y, w, h, r, g, b, alpha) {
        ctx.fillStyle = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${alpha})`;
        ctx.fillRect(x, y, w, h);
      },
      sleepMark(large, x, y, alpha) {
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.textBaseline = 'top';
        ctx.fillStyle = `rgba(201,215,239,${alpha})`;
        ctx.fillText(large ? 'Z' : 'z', x, y);
      },
    };
  }

  function leaves(node) {
    return node.children ? node.children.flatMap(leaves) : [node];
  }

  // Mirror PetPaneLayout. Measurements arrive keyed by terminal, but the
  // resident belongs to the split group even when its selected tab changes.
  function measure(space, { frames, handles, compact, width, height }) {
    if (compact || !frames?.length || !(width > 0 && height > 0)) return null;
    const groups = leaves(space.tree);
    if (frames.length !== groups.length) return null;
    const rects = new Map();
    for (const group of groups) {
      const f = frames.find(frame => frame.key === group.tabs[group.tab]);
      if (!f || rects.has(group.key) || ![f.x, f.y, f.w, f.h].every(Number.isFinite)) return null;
      // PaneFrame.parse rounds the two edges independently on the Mac.
      const x = Math.round(f.x), y = Math.round(f.y);
      const w = Math.round(f.x + f.w) - x, h = Math.round(f.y + f.h) - y;
      if (w < 1 || h < 1) return null;
      rects.set(group.key, { x, y, w, h });
    }
    const dividers = (handles || []).filter(d => d.id && (d.axis === 'x' || d.axis === 'y') &&
      [d.x, d.y, d.w, d.h].every(Number.isFinite) && d.w > 0 && d.h > 0);
    return { workspace: space.id, width, height, rects, dividers };
  }

  function paneStatus(pane) {
    if (pane.agent === 'shell') return 1;
    if (pane.status === 'running' || pane.status === 'swarm') return 2;
    return pane.attention && pane.attentionReason === 'result' ? 3 : 0;
  }

  class WorkspacePetsEngine {
    constructor(canvas, terminals = document.getElementById('mockTerminals')) {
      this.canvas = canvas;
      this.canvas.hidden = true;
      this.terminals = terminals;
      this.cursor = 0;
      this.cursors = [''];
      this.ctx = canvas.getContext('2d');
      this.keys = new Map();
      this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motion.addEventListener('change', () => this.applyLayout());
      document.addEventListener('visibilitychange', () => this.applyLayout());
      window.addEventListener('resize', () => this.draw());
      const leave = () => this.leave();
      const move = e => {
        if (e.pointerType === 'touch' || e.buttons) return leave();
        // The pointer may already be resting over a pet when the sheets
        // finish decoding. Honor the last hover unless a press/exit cleared it.
        if (!this.engine && this.layout && !document.hidden && !this.motion.matches) {
          this.pendingPointer = [e.clientX, e.clientY];
          return;
        }
        if (!this.running) return;
        this.setCursor(this.engine.pets_move(e.clientX, e.clientY));
      };
      document.documentElement.addEventListener('pointerenter', move);
      window.addEventListener('pointermove', move);
      // Restore work mode before click-to-focus, selection, or dragging.
      window.addEventListener('pointerdown', leave, true);
      window.addEventListener('pointercancel', leave);
      document.documentElement.addEventListener('pointerleave', leave);
      window.addEventListener('blur', leave);
      this.tick = this.tick.bind(this);
      this.ready = this.load().catch(error => {
        this.canvas.hidden = true;
        console.error('Workspace pets unavailable', error);
      });
    }

    async load() {
      const assets = await loadAssets();
      const { exports } = await WebAssembly.instantiate(assets.module, {
        canvas: drawingTarget(this.ctx, assets),
        // Embedded Swift seeds its dictionary hashes independently of the
        // simulation's seeded random stream. No filesystem or network imports.
        wasi_snapshot_preview1: {
          random_get(ptr, size) {
            crypto.getRandomValues(new Uint8Array(exports.memory.buffer, ptr, size));
            return 0;
          },
        },
      });
      this.interval = exports.pets_init(BigInt(Date.now() - Date.UTC(2001, 0, 1)));
      this.engine = exports;
      // Optional cursor support must never take down the simulation. Older
      // modules can still draw, and some browsers restrict canvas readback.
      if (exports.pets_cursor && this.terminals) {
        try {
          const side = exports.pets_cursor(0), center = Math.floor(side / 2);
          this.canvas.width = this.canvas.height = side;
          for (let id = 1; exports.pets_cursor(id); id++) {
            this.cursors.push(`url("${this.canvas.toDataURL()}") ${center} ${center}, text`);
            this.ctx.clearRect(0, 0, side, side);
          }
        } catch (error) {
          console.warn('Workspace pet cursors unavailable', error);
        }
      }
      this.applyLayout();
      if (this.running && this.pendingPointer) this.setCursor(exports.pets_move(...this.pendingPointer));
      this.pendingPointer = null;
    }

    setCursor(id) {
      if (!this.cursors[id]) id = 0;
      if (this.cursor === id) return;
      this.cursor = id;
      this.terminals.style.cursor = this.cursors[id];
      if (document.documentElement?.style) document.documentElement.style.cursor = this.cursors[id];
    }

    leave() {
      this.pendingPointer = null;
      this.engine?.pets_leave();
      this.setCursor(0);
    }

    key(name) {
      if (!this.keys.has(name)) this.keys.set(name, this.keys.size + 1);
      return this.keys.get(name);
    }

    receiveFrames(space, message) {
      this.geometry = measure(space, message);
    }

    sync(space, enabled) {
      const g = this.geometry;
      let layout = null;
      if (enabled && g?.workspace === space.id) {
        const groups = leaves(space.tree);
        const panes = [];
        for (const group of groups) {
          const rect = g.rects.get(group.key);
          const pane = space.panes.find(p => p.id === group.tabs[group.tab]);
          if (!rect || !pane) break;
          panes.push({ id: group.key, ...rect, active: pane.id === space.active, status: paneStatus(pane) });
        }
        if (panes.length === groups.length && panes.length === g.rects.size) {
          layout = { workspace: space.id, width: g.width, height: g.height, panes, dividers: g.dividers };
        }
      }
      // The mock host republishes its clock and transcripts. A repeat snapshot
      // must not look like a divider drag or restart the animation timer.
      const signature = JSON.stringify(layout);
      if (this.signature === signature) return;
      this.signature = signature;
      this.layout = layout;
      this.applyLayout();
    }

    pause() {
      if (this.running) cancelAnimationFrame(this.raf);
      this.running = false;
      this.leave();
    }

    applyLayout() {
      const sim = this.engine;
      if (!sim || !this.layout || document.hidden) {
        this.canvas.hidden = true;
        this.pause();
        return;
      }
      const { workspace, width, height, panes, dividers } = this.layout;
      for (const p of panes) sim.pets_pane(this.key(p.id), p.x, p.y, p.w, p.h, +p.active, p.status);
      for (const d of dividers) sim.pets_divider(this.key(d.id), +(d.axis === 'x'), d.x, d.y, d.w, d.h);
      const now = performance.now() / 1000;
      const count = sim.pets_layout(this.key(workspace), width, height, now);
      this.canvas.hidden = !count;
      if (!count || this.motion.matches) this.pause();
      if (!count) return;
      this.draw();
      // Keep advancing during a continuous resize, even if its updates
      // arrive faster than the simulation's clock.
      if (this.running || this.motion.matches) return;
      this.running = true;
      this.lastTime = now;
      this.elapsed = 0;
      this.raf = requestAnimationFrame(this.tick);
    }

    tick(ms) {
      const now = ms / 1000;
      this.elapsed += Math.max(0, Math.min(0.05, now - this.lastTime));
      this.lastTime = now;
      if (this.elapsed >= this.interval) {
        while (this.elapsed >= this.interval) {
          if (this.engine.pets_step(this.interval) === 0) {
            this.canvas.hidden = true;
            this.pause();
            return;
          }
          this.elapsed -= this.interval;
        }
        this.draw();
      }
      this.raf = requestAnimationFrame(this.tick);
    }

    draw() {
      if (!this.engine || !this.layout || this.canvas.hidden) return;
      const { ctx, canvas } = this;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      this.setCursor(this.engine.pets_draw(this.motion.matches ? 1 : 0));
    }
  }

  window.WorkspacePetsEngine = WorkspacePetsEngine;
})();
