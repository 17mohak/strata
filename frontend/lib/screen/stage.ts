/**
 * The deck view: four slabs in space, the window of time zoomed from the whole song down to a few bars in a flythrough.
 * The close-up is drawn over it in 2D, see closeup.ts.
 * React never touches this per frame; it reads the deck store and the player directly.
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { BREAK } from "../audio/breakup.ts";
import type { Relief } from "../engine/types.ts";
import { audible, controls, deck, taper } from "../state/deck.ts";
import { queue } from "../state/queue.ts";
import { stack } from "../state/stack.ts";
import { clashTexture, SongTextures } from "./data.ts";
import { COLOUR, LAYERS } from "./palette.ts";
import * as S from "./shaders.ts";

const LEN = 40, DEPTH = 5.8, THICK = 0.86;
/** lanes: how much of the road lies behind the playhead, and how much of that is in the picture */
const BEHIND = 0.11, SEEN = 0.075;

/** Critically damped follow: no overshoot, same feel at any frame rate. */
class Spring {
  v = 0;
  x: number;
  constructor(x: number) {
    this.x = x;
  }
  to(goal: number, dt: number, speed = 6) {
    const e = Math.exp(-speed * dt), d = this.x - goal, k = (this.v + speed * d) * dt;
    this.v = (this.v - speed * k) * e;
    this.x = goal + (d + k) * e;
    return this.x;
  }
}

export interface View {
  t0: number;
  t1: number;
  play: number;
  /** 0 = one song, 1 = a second one laid over it */
  stack: number;
  /** 0 = 3D deck, 1 = cross-section */
  section: number;
  open: number;
  fly: number;
  /** true when the layers run towards the viewer side by side, as on a phone */
  lanes: boolean;
  /** screen position of a layer's front edge at a time (on lanes: of its middle, or of the whole road for layer -1), in CSS pixels, or null when out of sight */
  project(t: number, layer: number, lift?: number, back?: boolean, guest?: boolean): { x: number; y: number; near: number } | null;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 2, 0.1, 200);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private tex = new SongTextures();
  private shared: Record<string, THREE.IUniform>;
  private slabs: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  /** the second song: its own ground, gains and levels, on the first one's clock */
  private tex2 = new SongTextures();
  private shared2: Record<string, THREE.IUniform>;
  private slabs2: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private relief2: Relief | null = null;
  private slid = 0;
  private glass = new Spring(+(deck.get().look === "glass"));
  private stacked = new Spring(0);
  private slide = new Spring(0);
  private gain2 = LAYERS.map(() => new Spring(1));
  private live2 = new Float32Array(4);
  private gates: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private shards: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private motes: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private raf = 0;
  private last = 0;
  private time = 0;
  private relief: Relief | null = null;
  private clear = false;
  private analysis: unknown = undefined;
  private crackCount = 0;
  private crackAt = -99;
  private eye = [new Spring(0), new Spring(2.2), new Spring(23)];
  private look = [new Spring(0), new Spring(0), new Spring(0)];
  private open = new Spring(0);
  private section = new Spring(0);
  private flying = new Spring(0);
  private zoom0 = new Spring(0);
  private zoom1 = new Spring(1);
  private gain = LAYERS.map(() => new Spring(1));
  private live = new Float32Array(4);
  private kick = 0;
  /** Four lanes above four faders, instead of a block seen from the side. */
  lanes = false;
  /** bars ahead on lanes; two fingers change it */
  private bars = 8;
  private road = 1;
  private orbit = { yaw: 0, pitch: 0, dist: 1, vy: 0, vp: 0, held: false };
  private reduced: MediaQueryList;
  private observer: ResizeObserver;
  view: View;
  onFrame: (v: View, dt: number) => void = () => {};
  private taps = new Set<() => void>();
  /** Run something right after each frame is drawn, while the picture is still readable. */
  tap(f: () => void): () => void {
    this.taps.add(f);
    return () => void this.taps.delete(f);
  }
  /** milliseconds of page work per frame, smoothed; shown by the ?fps switch */
  cost = 0;
  fps = 60;
  private readonly host: HTMLElement;

  constructor(host: HTMLElement, canvas: HTMLCanvasElement) {
    this.host = host;
    this.crackCount = deck.get().cracks; // a stage that opens late has not missed a crack
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", alpha: false });
    this.renderer.setClearColor(0x030404, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.35;
    const rock = new THREE.TextureLoader().load("/hw/rock.webp");
    rock.wrapS = rock.wrapT = THREE.RepeatWrapping;
    rock.anisotropy = 8;
    rock.generateMipmaps = true;
    this.shared = {
      uBands: { value: this.tex.bands }, uBandsLow: { value: this.tex.bandsLow }, uLevel: { value: this.tex.level }, uMarks: { value: this.tex.marks },
      uDur: { value: 1 }, uT0: { value: 0 }, uT1: { value: 1 }, uPlay: { value: 0 }, uFine: { value: 0 }, uSolid: { value: 1 }, uTime: { value: 0 }, uSplit: { value: 0 }, uGlass: { value: 0 }, uLane: { value: 0 },
      uGain: { value: new THREE.Vector4(1, 1, 1, 1) }, uLive: { value: new THREE.Vector4() },
      uFrom: { value: 0 }, uTo: { value: 1 }, uSlide: { value: 0 }, uGuest: { value: 0 }, uFog: { value: 1 }, uTotal: { value: 1 }, uClash: { value: clashTexture([], 1) }, uBoth: { value: new THREE.Vector4(0, 0, 0, 0) },
      uRock: { value: rock }, uLen: { value: LEN }, uDepth: { value: DEPTH }, uThick: { value: THICK }, uCrack: { value: 0 }, uShake: { value: 0 },
    };
    this.shared2 = {
      ...this.shared,
      uBands: { value: this.tex2.bands }, uBandsLow: { value: this.tex2.bandsLow }, uLevel: { value: this.tex2.level }, uMarks: { value: this.tex2.marks },
      uDur: { value: 1 }, uFrom: { value: 0 }, uTo: { value: 1 }, uSlide: { value: 0 }, uGuest: { value: 1 }, uSolid: { value: 0 }, uCrack: { value: 0 },
      uGain: { value: new THREE.Vector4(1, 1, 1, 1) }, uLive: { value: new THREE.Vector4() },
    };
    const geometry = slabGeometry();
    for (const [shared, slabs] of [[this.shared, this.slabs], [this.shared2, this.slabs2]] as const) LAYERS.forEach((s, i) => {
      const material = new THREE.ShaderMaterial({
        vertexShader: S.slabVertex, fragmentShader: S.slabFragment, side: THREE.DoubleSide,
        uniforms: {
          ...shared,
          uMask: { value: new THREE.Vector4(+(i === 0), +(i === 1), +(i === 2), +(i === 3)) },
          uColour: { value: new THREE.Color(COLOUR[s]) }, uIndex: { value: i }, uBase: { value: 0 }, uRelief: { value: 1.5 }, uFlip: { value: 1 },
        },
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      slabs.push(mesh);
      this.scene.add(mesh);
    });
    this.shards = shards();
    this.scene.add(this.shards);
    this.motes = motes(this.shared);
    this.scene.add(this.motes);
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.55, 0.55, 0.62);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.view = { t0: 0, t1: 1, play: 0, stack: 0, section: 0, open: 0, fly: 0, lanes: false, project: (t, l, lift, back, guest) => this.project(t, l, lift, back, guest) };
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.composer.dispose();
    this.renderer.dispose();
  }

  // ---- hand control in the 3D view
  grab() {
    this.orbit.held = true;
  }
  drag(dx: number, dy: number) {
    this.orbit.vy = -dx * 0.0042;
    this.orbit.vp = dy * 0.0042;
    this.orbit.yaw += this.orbit.vy;
    this.orbit.pitch += this.orbit.vp;
  }
  release() {
    this.orbit.held = false;
  }
  dolly(delta: number) {
    if (this.view.lanes) return void (this.bars = Math.max(3, Math.min(24, this.bars * Math.exp(delta * 0.0012))));
    this.orbit.dist = Math.max(0.45, Math.min(1.5, this.orbit.dist * Math.exp(delta * 0.0012)));
  }
  /** Seconds of music between the top and the bottom of the picture, for dragging the road by hand. */
  get reach() {
    return this.view.t1 - this.view.play;
  }
  home() {
    this.bars = 8;
    Object.assign(this.orbit, { yaw: 0, pitch: 0, dist: 1, vy: 0, vp: 0 });
  }

  private size = { w: 2, h: 2 };
  private film: [number, number] | null = null;
  /** Draw at a fixed size for recording, with the camera framed for it. null goes back to the glass. */
  shoot(size: [number, number] | null) {
    this.film = size;
    this.resize();
  }

  private resize() {
    const [w, h] = this.film ?? [Math.max(2, this.host.clientWidth), Math.max(2, this.host.clientHeight)];
    this.size = { w, h };
    // The screen is wide; past 2.2 megapixels extra sharpness costs frames and shows nothing.
    const ratio = this.film ? 1 : Math.min(devicePixelRatio, 2, Math.sqrt(2.2e6 / (w * h)));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.motes.material.uniforms.uPix.value = ratio;
  }

  private sync() {
    const s = deck.get();
    if (s.relief === this.relief && s.analysis === this.analysis) return;
    if (!s.relief || !s.song) {
      this.relief = s.relief;
      this.analysis = s.analysis;
      return;
    }
    const fresh = !this.relief;
    this.relief = s.relief;
    this.analysis = s.analysis;
    this.tex.update(s.relief, s.analysis, s.song.duration);
    this.shared.uBands.value = this.tex.bands;
    this.shared.uBandsLow.value = this.tex.bandsLow;
    this.shared.uLevel.value = this.tex.level;
    this.shared.uMarks.value = this.tex.marks;
    this.shared.uDur.value = s.song.duration;
    if (fresh) {
      this.zoom0.x = 0;
      this.zoom1.x = s.song.duration;
      this.zoom0.v = this.zoom1.v = 0;
      this.home();
    }
    for (const g of this.gates) this.scene.remove(g);
    this.gates = (s.analysis?.events ?? []).filter((e) => e.kind === "drop").map((e) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({
          vertexShader: S.gateVertex, fragmentShader: S.gateFragment, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
          uniforms: { ...this.shared, uAt: { value: e.time }, uLow: { value: 0 }, uHigh: { value: 0 }, uShow: { value: 0 } },
        }),
      );
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    });
  }

  /** Pick up a second song, or its new place. */
  private syncGuest() {
    const g = stack.get();
    if (g.relief === this.relief2) return;
    const had = this.relief2, start = g.span[0];
    this.relief2 = g.relief;
    if (!g.relief) return; // it fades out with the last picture it had
    const total = deck.get().total;
    this.tex2.update(g.relief, g.marks, total);
    const u = this.shared2;
    u.uBands.value = this.tex2.bands;
    u.uBandsLow.value = this.tex2.bandsLow;
    u.uLevel.value = this.tex2.level;
    u.uMarks.value = this.tex2.marks;
    u.uDur.value = total;
    [u.uFrom.value, u.uTo.value] = g.span;
    this.shared.uTotal.value = total;
    (this.shared.uClash.value as THREE.Texture).dispose();
    this.shared.uClash.value = clashTexture(g.clashes, total);
    // it comes in from the right; moved to another place, it slides there from where it was
    this.slide.x = had ? this.slid - start : total * 1.05 - start;
    this.slide.v = 0;
    this.slid = start;
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    // The splitter shares the graphics chip with this picture. While it works, a calm picture leaves it most of the chip.
    if ((deck.get().work?.device?.kind === "gpu" || queue.get().gpu) && now - this.last < 1000 / 24) return;
    const begun = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016);
    if (now - this.last > 1) this.fps += (1000 / (now - this.last) - this.fps) * 0.05;
    this.last = now;
    this.time += dt;
    this.sync();
    this.syncGuest();
    const s = deck.get(), calm = this.reduced.matches;
    const dur = s.total || 1, play = controls.position;

    if (s.cracks !== this.crackCount) {
      this.crackCount = s.cracks;
      this.crackAt = this.time;
      this.home();
    }
    const age = this.time - this.crackAt, tension = calm ? 0 : BREAK;
    const cracking = s.phase === "cracking", broken = s.phase === "open" || (cracking && age > tension);
    // the break itself is quicker than the settling after it
    const open = this.open.to(broken ? 1 : 0, dt, calm ? 9 : age < 1.6 ? 5.2 : 4);
    const solid = calm ? 1 - open : Math.max(0, 1 - open * 1.9);
    const section = this.section.to(s.view === "section" ? 1 : 0, dt, calm ? 14 : 6.5);
    const fly = this.flying.to(s.fly && s.view === "deck" ? 1 : 0, dt, calm ? 14 : 2.6);

    // --- what each layer is doing, straight from the audio thread
    let hit = 0;
    LAYERS.forEach((name, i) => {
      const m = controls.level(name), v = Math.min(1.4, Math.max(m.l, m.r) * 3.4);
      this.live[i] += (v - this.live[i]) * (v > this.live[i] ? 0.55 : 0.14);
      if (name === "drums") hit = Math.min(1, m.peak * 1.1);
      const on = s.phase === "solid" ? 1 : audible(s.strips, name) ? 0.25 + 0.75 * taper(s.strips[name].level) : 0;
      this.gain[i].to(on, dt, 11);
    });
    const g = stack.get(), stacked = this.stacked.to(g.guest && s.phase === "open" ? 1 : 0, dt, calm ? 12 : 3.4), slide = this.slide.to(0, dt, calm ? 60 : 2.8);
    LAYERS.forEach((name, i) => {
      const m = controls.guestLevel(name), v = Math.min(1.4, Math.max(m.l, m.r) * 3.4);
      this.live2[i] += (v - this.live2[i]) * (v > this.live2[i] ? 0.55 : 0.14);
      if (name === "drums") hit = Math.max(hit, Math.min(1, m.peak * 1.1));
      this.gain2[i].to(g.guest && audible(g.strips, name) ? 0.25 + 0.75 * taper(g.strips[name].level) : 0, dt, 11);
    });
    (this.shared2.uLive.value as THREE.Vector4).fromArray(this.live2);
    (this.shared2.uGain.value as THREE.Vector4).fromArray(this.gain2.map((x) => x.x));
    // a clash needs both sides: fade either one out and the red goes with it
    const landed = stacked * Math.max(0, 1 - Math.abs(slide) / 4);
    (this.shared.uBoth.value as THREE.Vector4).fromArray(this.gain.map((x, i) => Math.min(x.x, this.gain2[i].x) * landed));
    this.kick += (hit - this.kick) * (hit > this.kick ? 0.6 : 0.1);
    (this.shared.uLive.value as THREE.Vector4).fromArray(this.live);
    (this.shared.uGain.value as THREE.Vector4).set(this.gain[0].x, this.gain[1].x, this.gain[2].x, this.gain[3].x);

    // --- window of time on screen
    const flyWindow: [number, number] = [play - 5, play + 21];
    const lanes = this.lanes && !this.film, u = this.shared;
    if (lanes !== this.view.lanes) this.cut();
    this.view.lanes = lanes;
    u.uLane.value = +lanes;
    this.road = lanes ? Math.max(1, Math.min(2.4, 1.9 / this.camera.aspect)) : 1; // a tall picture sees further
    const beat = s.analysis?.grid, bar = beat ? (60 * beat.beatsPerBar) / beat.bpm : 2, ahead = Math.max(5, Math.min(60, bar * this.bars)) * this.road;
    const total = ahead / (1 - BEHIND);
    const deckT0 = lanes ? play - total * BEHIND : flyWindow[0] * fly, deckT1 = lanes ? play + ahead : dur + (flyWindow[1] - dur) * fly;
    const t0 = this.zoom0.to(deckT0, dt, lanes || fly > 0.5 || calm ? 30 : 9);
    const t1 = this.zoom1.to(deckT1, dt, lanes || fly > 0.5 || calm ? 30 : 9);
    u.uT0.value = t0;
    u.uT1.value = t1;
    u.uPlay.value = play;
    u.uTime.value = this.time;
    u.uSolid.value = solid;
    const span = t1 - t0;
    u.uFine.value = THREE.MathUtils.smoothstep(140 / Math.max(8, span), 1, 4);
    u.uCrack.value = cracking && !broken ? Math.min(1, age / tension) : broken && age < 2 ? Math.exp(-(age - tension) * 4) : 0;

    // --- layers
    const depthPulse = calm ? 0 : this.kick * 0.05;
    const gap = THICK + open * (1 - section) * (1.95 + depthPulse + stacked * 1.15);
    const bases = LAYERS.map((_, i) => (lanes ? 0 : (1.5 - i) * gap));
    // side by side: one road until the split, then a gap opens between the lanes
    const pitch = DEPTH + (lanes ? open * 0.75 : 0), lane = (i: number) => (lanes ? (i - 1.5) * pitch : 0), share = lanes ? 1 - 0.52 * stacked : 1;
    const glass = (this.shared.uGlass.value = this.glass.to(s.look === "glass" ? 1 : 0, dt, calm ? 14 : 5)), clear = glass > 0.01;
    if (clear !== this.clear) {
      this.clear = clear;
      // sheets one can see through are drawn from the far one to the near one
      [this.slabs, this.slabs2].forEach((set) => set.forEach((m) => {
        m.material.transparent = clear;
        m.material.depthWrite = !clear;
        m.material.needsUpdate = true;
      }));
    }
    const above = this.camera.position.y >= 0;
    [this.slabs2, this.slabs].forEach((set, k) => set.forEach((m, i) => (m.renderOrder = clear ? (above ? 3 - i : i) * 2 + k : 0)));
    this.slabs.forEach((m, i) => {
      m.material.uniforms.uBase.value = bases[i];
      m.material.uniforms.uRelief.value = lanes ? 1.9 : 1.25 * (i === 0 ? 1 : 0.35 + 0.65 * open) * (1 - section * 0.6);
      const kickOut = calm || !cracking ? 0 : Math.sin(Math.min(1, Math.max(0, age - tension) / 0.9) * Math.PI) * [0.05, -0.035, 0.03, -0.045][i];
      m.rotation.z = lanes ? 0 : kickOut;
      m.rotation.x = kickOut * (lanes ? 1.4 : 0.6);
      m.position.set(0, lanes ? kickOut * 9 : 0, lane(i) - (lanes ? DEPTH * 0.26 * stacked : 0));
      m.scale.set(this.road, 1, share);
      m.material.uniforms.uFlip.value = lanes && i > 1 ? -1 : 1;
      m.visible = section < 0.995;
    });
    const span2 = (slide / Math.max(1, span)) * LEN;
    this.slabs2.forEach((m, i) => {
      m.material.uniforms.uBase.value = lanes ? 0 : bases[i] - (gap - THICK) * 0.6 - THICK * 0.42;
      m.material.uniforms.uRelief.value = (lanes ? 1.7 : 0.95) * stacked;
      // two songs share each lane, the second one on the right
      m.position.z = lane(i) + (lanes ? DEPTH * 0.26 : 0);
      m.scale.set(this.road, 1, lanes ? 0.48 : 1);
      m.material.uniforms.uFlip.value = lanes && i > 1 ? -1 : 1;
      m.visible = stacked > 0.01 && section < 0.995;
    });
    this.shared.uTo.value = s.song?.duration || 1;
    this.shared2.uSlide.value = span2 + (1 - stacked) * (g.guest ? 0 : LEN * 1.4);
    for (const g of this.gates) {
      g.material.uniforms.uLow.value = bases[3] - THICK * 0.5;
      g.material.uniforms.uHigh.value = bases[0] + THICK * 0.5 + 1.5;
      g.scale.set(this.road, 1, lanes ? (3 * pitch + DEPTH) / DEPTH : 1);
      g.material.uniforms.uShow.value = open * (1 - section) * 0.9;
      g.visible = open > 0.01 && section < 0.99;
    }
    this.shards.material.uniforms.uAge.value = calm ? 99 : age - tension;
    this.shards.material.uniforms.uLane.value = +lanes;
    this.shards.material.uniforms.uPitch.value = pitch;
    this.shards.material.uniforms.uHere.value = LEN * this.road * (BEHIND - 0.5);
    this.shards.visible = !calm && age > tension && age < tension + 2.6;
    const mote = this.motes.material.uniforms;
    mote.uTime.value = this.time;
    mote.uPull.value = fly * play * (LEN / 26);
    mote.uBurst.value = calm ? 0 : age > tension && age < 6 ? (1 - Math.exp(-(age - tension) * 2.2)) * Math.exp(-(age - tension) * 0.7) : 0;
    this.motes.visible = section < 0.9;

    if (lanes) this.aimLanes(dt, 3 * pitch + DEPTH, calm, age - tension, this.inDrop(play));
    else this.aim(dt, { stacked, open, fly, section, play, t0, t1, bases, calm, age: age - tension, drop: this.inDrop(play) });
    this.bloom.strength = (lanes ? 0.26 : 0.42) + this.kick * 0.18 + (age > tension && age < tension + 0.5 && !calm ? 1.6 * Math.exp(-(age - tension) * 7) : 0);
    // the close-up covers all of this, so the graphics chip can rest under it
    if (section < 0.995) this.composer.render(dt);

    Object.assign(this.view, { t0, t1, play, section, open, fly, stack: landed });
    this.onFrame(this.view, dt);
    for (const f of this.taps) f();
    this.cost += (performance.now() - begun - this.cost) * 0.05;
  };

  /** Forget where the camera came from, for a change of view that is not a movement. */
  private cut() {
    this.zoom0.v = this.zoom1.v = 0;
    this.home();
    this.fresh = true;
  }
  private fresh = false;

  /** Behind the playhead, looking down the road, tilted so that the road fills the bottom edge and ends just below the top one. */
  private aimLanes(dt: number, width: number, calm: boolean, age: number, drop: boolean) {
    const fov = 44, half = (fov / 2) * (Math.PI / 180), len = LEN * this.road, here = len * (BEHIND - 0.5), near = here - len * SEEN, far = len / 2;
    let tilt = 0.6, high = 10, back = 5;
    for (let i = 0; i < 8; i++) {
      high = ((width / 2) * 0.985 * Math.sin(tilt + half)) / (Math.sin(half) * this.camera.aspect);
      back = high / Math.tan(tilt + half);
      tilt = Math.atan2(high, back + far - near) + Math.atan(0.7 * Math.tan(half));
    }
    this.shared.uFog.value = 0.92 * Math.min(1, 34 / Math.hypot(high, back + len * 0.7));
    const x = near - back, eye = [x, high + THICK / 2, 0], look = [x + Math.cos(tilt) * 10, high + THICK / 2 - Math.sin(tilt) * 10, 0];
    const speed = calm || this.fresh ? 400 : 9, e = this.eye.map((sp, i) => sp.to(eye[i], dt, speed)), l = this.look.map((sp, i) => sp.to(look[i], dt, speed));
    this.fresh = false;
    const quake = !calm && age > 0 && age < 1.4 ? Math.exp(-age * 4.2) * 0.5 : 0, bump = !calm && deck.get().playing ? this.kick ** 3 * (drop ? 0.09 : 0.02) : 0;
    const sz = (Math.sin(this.time * 91) + Math.sin(this.time * 57)) * 0.5 * quake, sy = Math.sin(this.time * 103) * quake - bump;
    this.camera.position.set(e[0], e[1] + sy, e[2] + sz);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(l[0], l[1] + sy * 0.6, l[2] + sz * 0.4);
  }

  private inDrop(t: number) {
    const a = deck.get().analysis;
    return !!a?.sections.some((x) => (x.label === "drop" || x.label === "chorus") && t >= x.start && t < x.end);
  }

  private aim(dt: number, k: { stacked: number; open: number; fly: number; section: number; play: number; t0: number; t1: number; bases: number[]; calm: boolean; age: number; drop: boolean }) {
    const o = this.orbit;
    if (!o.held) {
      o.yaw += o.vy;
      o.pitch += o.vp;
      o.vy *= Math.exp(-dt * 4);
      o.vp *= Math.exp(-dt * 4);
    }
    o.pitch = Math.max(-0.5, Math.min(0.75, o.pitch));
    o.yaw = Math.max(-1.35, Math.min(1.35, o.yaw));
    const drift = k.calm ? 0 : Math.sin(this.time * 0.13) * 0.045;
    // Fit the block to the width of the screen whatever its shape
    const wide = Math.max(1, 3.7 / this.camera.aspect), tall = this.film ? 0.35 : 1 - THREE.MathUtils.smoothstep(this.camera.aspect, 0.9, 1.9);
    // on an upright screen the block turns to run into the distance, which keeps it large
    const fit = this.film ? 1.5 : wide + (1.62 - wide) * tall;
    this.shared.uFog.value = 1 / (1 + (fit - 1) * (1 - k.fly));
    // overview: three-quarter, further round and higher once the layers are apart
    const yaw = -0.13 - 0.25 * k.open - 0.62 * tall + drift + o.yaw, pitch = 0.17 + 0.25 * k.open + 0.08 * tall + drift * 0.3 + o.pitch;
    const dist = (27.5 + 8 * k.open + 8.5 * k.stacked) * o.dist * fit;
    const over = [Math.sin(yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist];
    // flight: low beside the top layer, looking along it. The road vanishes right of centre, so the
    // near rock fills the left and the layers fan out below.
    const xp = ((k.play - (k.t0 + k.t1) / 2) / (k.t1 - k.t0)) * LEN;
    const flyEye = [xp - 5.2 * o.dist, k.bases[0] + 1.75 + o.pitch * 5, 5.4 * o.dist + o.yaw * 6];
    const flyLook = [xp + 5.5, k.bases[1] + 0.35, -3.1];
    const side = [0, 0, 30 * fit];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const eye = over.map((v, i) => mix(mix(v, flyEye[i], k.fly), side[i], k.section));
    const look = [mix(mix(0, flyLook[0], k.fly), 0, k.section), mix(mix(-0.15 - 0.85 * k.open, flyLook[1], k.fly), 0, k.section), mix(mix(0, flyLook[2], k.fly), 0, k.section)];
    const speed = k.calm ? 30 : o.held ? 22 : k.age > 0 && k.age < 2 ? 3.4 : k.fly > 0.6 ? 14 : 5;
    const e = this.eye.map((sp, i) => sp.to(eye[i], dt, speed)), l = this.look.map((sp, i) => sp.to(look[i], dt, speed));
    let sx = 0, sy = 0;
    if (!k.calm) {
      const quake = k.age > 0 && k.age < 1.4 ? Math.exp(-k.age * 4.2) * 0.42 : 0;
      const bump = deck.get().playing && k.open > 0.8 ? this.kick ** 3 * (k.drop ? 0.075 : 0.012) * (1 - k.section) : 0;
      sx = (Math.sin(this.time * 91) + Math.sin(this.time * 57)) * 0.5 * quake;
      sy = Math.sin(this.time * 103) * quake - bump;
    }
    this.camera.position.set(e[0] + sx, e[1] + sy, e[2]);
    this.camera.fov = mix(mix(27, 50, k.fly), 27, k.section);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(l[0] + sx * 0.4, l[1] + sy * 0.6, l[2]);
  }

  private point = new THREE.Vector3();
  private project(t: number, layer: number, lift = 0, back = false, guest = false) {
    const { t0, t1 } = this.view;
    if (t < t0 - 0.01 || t > t1 + 0.01) return null;
    const slab = (guest ? this.slabs2 : this.slabs)[Math.max(0, layer)], base = slab.material.uniforms.uBase.value as number, lanes = this.view.lanes;
    this.point.set(((t - (t0 + t1) / 2) / (t1 - t0)) * LEN * this.road, base + THICK * 0.5 + lift, lanes ? (layer < 0 ? 0 : slab.position.z) : back ? -DEPTH / 2 : DEPTH / 2);
    const near = this.point.distanceTo(this.camera.position);
    this.point.project(this.camera);
    if (this.point.z > 1 || Math.abs(this.point.x) > 1.15 || Math.abs(this.point.y) > 1.2) return null;
    return { x: ((this.point.x + 1) / 2) * this.size.w, y: ((1 - this.point.y) / 2) * this.size.h, near };
  }
}

/** One grid used by all four layers: top surface, broken front face and the two ends. */
function slabGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], kind: number[] = [], index: number[] = [];
  const sheet = (nu: number, nv: number, k: number) => {
    const at = pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      pos.push(i / nu, j / nv, 0);
      kind.push(k);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = at + j * (nu + 1) + i;
      index.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
  };
  sheet(900, 26, 0);
  sheet(900, 6, 1);
  sheet(26, 5, 2);
  sheet(26, 5, 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("kind", new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(index);
  return g;
}

function shards() {
  const N = 260, base = new THREE.TetrahedronGeometry(1, 0), g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  g.setAttribute("normal", base.getAttribute("normal"));
  const origin = new Float32Array(N * 3), velocity = new Float32Array(N * 3), axis = new Float32Array(N * 3), size = new Float32Array(N), delay = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const seam = [THICK, 0, -THICK][i % 3], front = Math.random() < 0.75;
    origin.set([(Math.random() - 0.5) * LEN * 0.95, seam, front ? DEPTH / 2 : (Math.random() - 0.5) * DEPTH], i * 3);
    velocity.set([(Math.random() - 0.5) * 3.5, (Math.random() - 0.35) * 5 + seam * 0.8, (front ? 1 : 0.3) * (1.5 + Math.random() * 6)], i * 3);
    axis.set([Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5], i * 3);
    size[i] = 0.03 + Math.random() ** 3 * 0.26;
    delay[i] = Math.abs(origin[i * 3]) * 0.006 + Math.random() * 0.05;
  }
  const add = (n: string, a: Float32Array, k: number) => g.setAttribute(n, new THREE.InstancedBufferAttribute(a, k));
  add("origin", origin, 3);
  add("velocity", velocity, 3);
  add("axis", axis, 3);
  add("size", size, 1);
  add("delay", delay, 1);
  g.instanceCount = N;
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: S.shardVertex, fragmentShader: S.shardFragment, uniforms: { uAge: { value: 99 }, uSpread: { value: 1 }, uLane: { value: 0 }, uPitch: { value: DEPTH }, uHere: { value: 0 } } }));
  m.frustumCulled = false;
  return m;
}

function motes(shared: Record<string, THREE.IUniform>) {
  const N = 420, p = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    p.set([(Math.random() - 0.5) * 48, (Math.random() - 0.5) * 13, (Math.random() - 0.5) * 22], i * 3);
    seed[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    vertexShader: S.moteVertex, fragmentShader: S.moteFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: shared.uTime, uPix: { value: 1 }, uBurst: { value: 0 }, uPull: { value: 0 } },
  }));
  m.frustumCulled = false;
  return m;
}
