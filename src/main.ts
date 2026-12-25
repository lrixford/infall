import GUI, { type NumberController } from 'lil-gui';
import { exportMp4 } from './export';
import { params, REF_HEIGHT } from './params';
import { Renderer } from './renderer';
import { letGo } from './figure';
import { TAGS } from './tags';
import { anglesAt, BONES, JOINTS, poseAt, projectAt } from './skeleton';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const scrub = $<HTMLInputElement>('scrub');
const playButton = $<HTMLButtonElement>('play');
const timeLabel = $('time');

const renderer = new Renderer($<HTMLCanvasElement>('c'), params);
const view = { resolution: 0.5 };

let time = 0;
let playing = false;
let last = 0;
let dirty = true;
let external = false; // a script is driving the renderer

function setPlaying(on: boolean): void {
  if (on && time >= params.duration) time = 0;
  playing = on;
  playButton.textContent = on ? 'Pause' : 'Play';
}

function logCoverage(): void {
  renderer.layers.figure = false;
  const measured = renderer.measureCoverage(0);
  renderer.layers.figure = true;
  console.log(`N = ${renderer.field.count}, lambda0 = ${measured.toFixed(3)} (target ${params.lambda0})`);
  dirty = true;
}

function resize(): void {
  renderer.setHeight(Math.round(REF_HEIGHT * view.resolution));
  dirty = true;
}

function rebuild(): void {
  renderer.rebuild();
  logCoverage();
}

function tick(now: number): void {
  requestAnimationFrame(tick);
  const elapsed = (now - last) / 1000;
  last = now;
  if (external) return;
  if (playing) {
    time = Math.min(time + elapsed, params.duration);
    if (time >= params.duration) setPlaying(false);
    dirty = true;
  }
  if (!dirty) return;
  dirty = false;
  renderer.render(time);
  scrub.value = String(time);
  const lambda = renderer.timeline.lambdaAt(time);
  timeLabel.textContent = `${time.toFixed(2)} s   λ ${lambda.toFixed(2)}   rise ${renderer.timeline.riseAt(time).toFixed(2)}`;
}

scrub.max = String(params.duration);
scrub.addEventListener('input', () => { time = Number(scrub.value); dirty = true; });
playButton.addEventListener('click', () => setPlaying(!playing));
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || (e.target instanceof HTMLInputElement && e.target.type !== 'range')) return;
  e.preventDefault(); // also stops a focused button from toggling twice
  if (!e.repeat) setPlaying(!playing);
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && e.target instanceof HTMLButtonElement) e.preventDefault();
});

const gui = new GUI({ title: 'Infall Fifty' });
gui.domElement.style.maxHeight = 'calc(100% - 48px)'; // keep clear of the time readout
const redraw = () => { dirty = true; };

const preview = gui.addFolder('Preview');
preview.add(view, 'resolution', { '25%': 0.25, '50%': 0.5, '100%': 1 }).onChange(resize);
preview.add(params, 'lambda0', 1, 30, 0.5).name('lambda0 (coverage)').onFinishChange(rebuild);

const actions = {
  async exportMp4() {
    if (external) return;
    setPlaying(false);
    external = true;
    gui.hide(); // the film must not change under the encoder
    try {
      const blob = await exportMp4(renderer, params, (done, total) => {
        timeLabel.textContent = `Exporting frame ${done} of ${total}`;
      });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `infall-fifty-seed-${params.seed}.mp4`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error));
    } finally {
      external = false;
      gui.show();
      resize();
    }
  },
};
gui.add(actions, 'exportMp4').name('Export MP4 (1080p60)');

const cover = gui.addFolder('Thinning');
const timeSliders: (NumberController | null)[] = [];
/** Limits keep the keys in time order. */
function limitTimes(): void {
  timeSliders.forEach((s, j) => {
    s?.min(params.cover[j - 1][0] + 0.1);
    s?.max((params.cover[j + 1]?.[0] ?? params.duration + 0.1) - 0.1);
  });
}
params.cover.forEach((key, i) => {
  const row = cover.addFolder(`Key ${i + 1}`);
  const update = () => {
    limitTimes();
    renderer.retime();
    redraw();
  };
  timeSliders.push(i === 0 ? null
    : row.add(key, '0', 0, params.duration, 0.1).name('time (s)').onChange(update) as NumberController);
  row.add(key, '1', i === 0 ? 1 : 0, 30, 0.01).name('coverage').onChange(update);
});
limitTimes();

const edges = gui.addFolder('Edges leave first');
edges.add(params, 'edgeStart', 0, 20, 0.1).onChange(redraw);
edges.add(params, 'edgeEnd', 20.1, 40, 0.1).onChange(redraw);
edges.add(params, 'edgeStrength', 0, 6, 0.1).onChange(redraw);
edges.add(params, 'edgeCurve', 0.5, 100, 0.5).onChange(redraw);
edges.add(params, 'edgeKeep', 0.01, 1, 0.01).onChange(redraw);
edges.add(params, 'edgePull', 0, 10, 0.1).onChange(redraw);

const figure = gui.addFolder('Figure');
figure.add(params, 'figLines', 100, 8000, 1).onFinishChange(rebuild);
figure.add(params, 'zFig', 6, 30, 0.5).onChange(redraw);
figure.add(params, 'figDepth', 0, 1.5, 0.05).onChange(redraw);
figure.add(params, 'figHeightFrac', 0.2, 1, 0.01).onChange(redraw);

const flail = gui.addFolder('Flail');
flail.add(params, 'flailAmp', 0, 2, 0.05).onChange(redraw);
flail.add(params, 'flailHz', 0.01, 0.4, 0.005).onChange(redraw);

const stray = gui.addFolder('Loose lines');
stray.add(params, 'strayShare', 0, 0.5, 0.01).onChange(redraw);
stray.add(params, 'strayStart', 0, 50, 0.0005).onChange(redraw);
stray.add(params, 'strayEnd', 0, 50, 0.5).onChange(redraw);

const dissolve = gui.addFolder('Dissolve');
dissolve.add(params, 'relStart', 20, 50, 0.5).onChange(redraw);
dissolve.add(params, 'relSpan', 0, 20, 0.5).onChange(redraw);
dissolve.add(params, 'relGamma', 0.2, 4, 0.1).onChange(redraw);
dissolve.add(params, 'relJitter', 0, 5, 0.1).onChange(redraw);
dissolve.add(params, 'figAccel', 0.1, 10, 0.1).onChange(redraw);
dissolve.add(params, 'figVmax', 0.5, 20, 0.0001).onChange(redraw);
dissolve.add(params, 'rushStart', 20, 50, 0.5).onChange(redraw);
dissolve.add(params, 'rushGain', 0, 5, 0.1).onChange(redraw);

const reach = gui.addFolder('Reach');
reach.add(params, 'reachStart', 15, 40, 0.1).onChange(redraw);
reach.add(params, 'reachEnd', 15, 45, 0.1).onChange(redraw);
reach.add(params, 'reachAmt', 0, 1, 0.05).onChange(redraw);

const line = gui.addFolder('Lines');
line.add(params, 'lenMin', 0.02, 1, 0.01).onFinishChange(rebuild);
line.add(params, 'lenMax', 0.02, 1, 0.01).onFinishChange(rebuild);
line.add(params, 'widthPx', 0.5, 6, 0.1).onFinishChange(rebuild);
line.add(params, 'minLenPx', 0, 20, 0.5).onFinishChange(rebuild);

const shake = gui.addFolder('Shake');
shake.add(params, 'shakeAmp', 0, 0.3, 0.005).onFinishChange(rebuild);
shake.add(params, 'shakeHz', 0, 30, 0.5).onChange(redraw);
shake.add(params, 'yawAmp', 0, 1.5, 0.01).onChange(redraw);
shake.add(params, 'yawHz', 0, 30, 0.5).onChange(redraw);
shake.add(params, 'yawDrift', 0, 3, 0.05).onChange(redraw);
shake.add(params, 'zCalm', 5.5, 30, 0.5).onChange(redraw);

const space = gui.addFolder('Camera and layout');
space.add(params, 'seed', 1, 9999, 1).onFinishChange(rebuild);
space.add(params, 'fov', 20, 100, 1).onFinishChange(rebuild);
space.add(params, 'zClip', 0.2, 5, 0.1).onFinishChange(rebuild);
space.add(params, 'zFar', 10, 80, 1).onFinishChange(rebuild);
space.add(params, 'zFade', 0.05, 3, 0.05).onFinishChange(rebuild);

resize();
logCoverage();
requestAnimationFrame(tick);

const skeleton = { anglesAt, BONES, JOINTS, poseAt, projectAt };

declare global {
  interface Window {
    film: {
      renderer: Renderer; params: typeof params; skeleton: typeof skeleton;
      letGo: typeof letGo; tags: typeof TAGS; takeOver(): void;
    };
  }
}
/** Script access, used by scripts/. */
window.film = { renderer, params, skeleton, letGo, tags: TAGS, takeOver: () => { external = true; } };
