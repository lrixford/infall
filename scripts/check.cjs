// Acceptance checks, run in headless Chromium.
//   npm run build && npm run check
// With --frames it saves a PNG sequence instead of running the checks. Frames are
// numbered from t = 0, so ranges can be rendered by separate processes:
//   npm run check -- --frames out/f --height 540 --fps 30 --from 0 --to 25
// Needs Playwright (not a dependency of the film itself): npm i --no-save playwright
const fs = require('node:fs');
const path = require('node:path');
const { arg, openFilm } = require('./open.cjs');

async function main() {
  const { browser, page } = await openFilm();
  try {
    if (arg('frames')) await saveFrames(page, arg('frames'));
    else await runChecks(page);
  } finally {
    await browser.close();
  }
}

async function runChecks(page) {
  const frame = (t) => page.evaluate((time) => {
    const r = window.film.renderer;
    r.render(time);
    const px = r.readPixels();
    let nonWhite = 0, sum = 0, lit = 0, hash = 2166136261;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] < 255) nonWhite++;
      if (px[i] > 0) lit++;
      sum += px[i];
      hash = Math.imul(hash ^ px[i], 16777619);
    }
    const n = px.length / 4;
    return { nonWhite, lit, black: 1 - sum / 255 / n, hash: hash >>> 0 };
  }, t);
  const check = (ok, label) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) process.exitCode = 1;
  };

  const first = await frame(0);
  check(first.nonWhite === 0, `frame 0 non-white pixels: ${first.nonWhite}`);
  await page.evaluate(() => window.film.renderer.setHeight(540));
  const small = await frame(0);
  await page.evaluate(() => window.film.renderer.setHeight(1080));
  check(small.nonWhite === 0, `frame 0 non-white pixels at preview size: ${small.nonWhite}`);

  const layers = (l) => page.evaluate((x) => { window.film.renderer.layers = x; }, l);
  const both = { field: true, figure: true };
  const fieldOnly = { field: true, figure: false }, figureOnly = { field: false, figure: true };
  await layers(fieldOnly);
  const cov = await page.evaluate(() => window.film.renderer.measureCoverage(0));
  const target = await page.evaluate(() => window.film.params.lambda0);
  await layers(both);
  check(Math.abs(cov / target - 1) < 0.05, `lambda0 measured ${cov.toFixed(3)}, target ${target}`);
  const a = await frame(7.3);
  await frame(15);
  const b = await frame(7.3);
  check(a.hash === b.hash, `t = 7.3 repeats: ${a.hash} / ${b.hash}`);

  for (const t of [1, 7.3, 15, 21]) {
    const culled = await frame(t);
    await page.evaluate(() => { window.film.renderer.drawAll = true; });
    const all = await frame(t);
    await page.evaluate(() => { window.film.renderer.drawAll = false; });
    check(culled.hash === all.hash, `t = ${t}: skipping off-screen lines changes no pixel`);
  }

  // Pace, as the share of its distance to the camera that the far edge covers each second.
  const pace = await page.evaluate(() => {
    const { renderer: r, params: p } = window.film, out = [];
    for (let t = 0; t < 20; t++) {
      const a = r.timeline.riseAt(t), b = r.timeline.riseAt(t + 1);
      out.push({ speed: b - a, rate: (b - a) / (p.zFar - (a + b) / 2) });
    }
    return out;
  });
  console.log(`      field speed by second: ${pace.map((s) => s.speed.toFixed(1)).join(' ')}`);
  console.log(`      as a share of distance: ${pace.map((s) => s.rate.toFixed(2)).join(' ')}`);
  const jump = Math.max(...pace.slice(1).map((s, i) => pace[i].speed / s.speed));
  check(jump < 1.35, `the field eases evenly: sharpest slowdown ${jump.toFixed(2)}x in a second`);

  let crossed = null;
  for (let t = 6; t <= 11; t += 0.2) {
    if ((await frame(t)).black > 0.05) { crossed = t; break; }
  }
  check(crossed !== null && crossed > 6 && crossed <= 10, `black passes 5% at t = ${crossed?.toFixed(1)} s`);
  await layers(fieldOnly);
  const end = await frame(27);
  check(end.lit === 0, `t = 27 lit field pixels: ${end.lit}`);

  // With the flail off the figure holds still: its outline may only shiver with the shake.
  await page.evaluate(() => { window.film.params.flailAmp = 0; });
  await layers(figureOnly);
  const box = (t) => page.evaluate((time) => {
    const r = window.film.renderer, { width, height } = r.canvas;
    r.render(time);
    const px = r.readPixels();
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!px[(y * width + x) * 4]) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return [x0, x1, y0, y1];
  }, t);
  const early = await box(5), late = await box(18);
  await page.evaluate(() => { window.film.params.flailAmp = 1; });
  const drift = Math.max(...early.map((v, i) => Math.abs(v - late[i])));
  check(drift <= 12, `figure outline moves ${drift} px between t = 5 and 18, flail off (${late.join(', ')})`);

  const joints = await page.evaluate(() => {
    const { params: p, skeleton: k } = window.film;
    let feet = Infinity, stretch = 0, gap = 0, over = 0, speed = 0, headSpeed = 0, before = null;
    const range = {};
    for (let i = 0; i <= p.duration * 60; i++) {
      const t = i / 60, b = k.poseAt(t, p), a = k.anglesAt(t, p);
      for (const [from, to] of [[2, 3], [4, 5], [6, 7], [8, 9]]) {
        gap = Math.max(gap, Math.hypot(...[0, 1, 2].map((n) => b[from * 6 + 3 + n] - b[to * 6 + n])));
      }
      feet = Math.min(feet, Math.hypot(...[0, 1, 2].map((n) => b[7 * 6 + 3 + n] - b[9 * 6 + 3 + n])));
      k.BONES.forEach((bone, j) => {
        const len = Math.hypot(...[0, 1, 2].map((n) => b[j * 6 + 3 + n] - b[j * 6 + n]));
        stretch = Math.max(stretch, Math.abs(len / bone.length - 1));
      });
      for (const [n, v] of Object.entries(a)) {
        over = Math.max(over, Math.abs(v - k.JOINTS[n].rest) - k.JOINTS[n].amp);
        range[n] = [Math.min(range[n]?.[0] ?? v, v), Math.max(range[n]?.[1] ?? v, v)];
        if (before) speed = Math.max(speed, Math.abs(v - before[n]) * 60);
      }
      if (before) headSpeed = Math.max(headSpeed, Math.abs(a.head - before.head) * 60);
      before = a;
    }
    return { feet, stretch, gap, over, speed, headSpeed, range };
  });
  check(joints.gap < 1e-6, `limbs stay attached: largest elbow or knee gap ${joints.gap}`);
  check(joints.feet > 0.1, `feet stay apart: closest ${joints.feet.toFixed(3)} figure heights`);
  check(joints.stretch < 1e-4, `bones keep their length in 3D: worst change ${(joints.stretch * 100).toFixed(4)}%`);
  check(joints.over <= 0, `no joint passes rest +/- amplitude (closest ${(-joints.over).toFixed(2)} deg inside)`);
  console.log(`      fastest joint ${joints.speed.toFixed(1)} deg/s, head ${joints.headSpeed.toFixed(1)} deg/s`);

  // Dissolve: brightness along the torso's axis against its two edges, then the last light.
  const torso = (t) => page.evaluate((time) => {
    const { renderer: r, params: p, skeleton: k } = window.film, { width, height } = r.canvas;
    r.render(time);
    const px = r.readPixels(), unit = p.figHeightFrac * height;
    const [ax, ay, bx, by] = k.projectAt(time, p), n = Math.hypot(bx - ax, by - ay);
    const strip = (s) => {
      let sum = 0;
      for (let i = 0; i < 400; i++) {
        const u = 0.15 + 0.7 * Math.floor(i / 9) / 44, w = (s + ((i % 9) - 4) * 0.03) * k.BONES[0].radius;
        const x = ax + (bx - ax) * u - ((by - ay) / n) * w, y = ay + (by - ay) * u + ((bx - ax) / n) * w;
        sum += px[(Math.round(height / 2 + y * unit) * width + Math.round(width / 2 + x * unit)) * 4];
      }
      return sum / 400 / 255;
    };
    return { axis: strip(0), edge: (strip(-0.88) + strip(0.88)) / 2 };
  }, t);
  for (const t of [25, 28, 31, 33]) {
    const b = await torso(t);
    console.log(`      t = ${t}: torso white, axis ${(b.axis * 100).toFixed(0)}%, edges ${(b.edge * 100).toFixed(0)}%`);
    if (t === 31) check(b.axis < 0.6 * b.edge, 'midway through the dissolve the torso is hollow');
  }
  await layers(both);

  // The reach: a small, slow move of the hand toward the camera (figure heights).
  const hand = await page.evaluate(() => {
    const { params: p, skeleton: k } = window.film;
    const at = (t) => [...k.poseAt(t, p).slice(21, 24)];
    const amt = p.reachAmt, moved = at(p.reachEnd);
    p.reachAmt = 0;
    const still = at(p.reachEnd);
    p.reachAmt = amt;
    return moved.map((v, i) => v - still[i]);
  });
  console.log(`      the reach moves the hand by ${hand.map((v) => v.toFixed(2)).join(', ')} (right, up, toward camera)`);
  check(hand[2] > 0.03, 'the hand comes toward the camera');
  check(Math.hypot(...hand) < 0.3, 'the reach is subtle');

  // Something is always flying: light well clear of the body, in thousands of pixels.
  const flying = [];
  for (let t = 20; t <= 34; t++) {
    flying.push(await page.evaluate((time) => {
      const { renderer: r, params: p, skeleton: k } = window.film, { width, height } = r.canvas;
      r.render(time);
      const px = r.readPixels(), unit = p.figHeightFrac * height, b = k.projectAt(time, p).map((v) => v * unit);
      let n = 0;
      for (let i = 0; i < width * height; i++) {
        if (px[i * 4] < 64) continue;
        const x = (i % width) - width / 2, y = Math.floor(i / width) - height / 2;
        const onBody = k.BONES.some((bone, j) => {
          const [ax, ay, bx, by] = b.subarray(j * 4, j * 4 + 4), dx = bx - ax, dy = by - ay;
          const u = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0), 1);
          return Math.hypot(x - ax - u * dx, y - ay - u * dy) < bone.radius * unit + 25;
        });
        if (!onBody) n++;
      }
      return n / 1000;
    }, t));
  }
  console.log(`      flying at t = 20..34: ${flying.map((n) => n.toFixed(1)).join(' ')}`);
  check(Math.min(...flying) > 3, `lines are always flying: fewest ${Math.min(...flying).toFixed(1)}k px`);
  // The numbers behind the film: 1,976 lines; 18,262 ms (a day each for 50 years) from the first
  // line letting go to black; 2,026 ms from the last line letting go to black.
  const timing = await page.evaluate(() => {
    const { renderer: r, params: p, letGo } = window.film;
    const lit = (t) => { r.render(t); return r.readPixels().some((v, i) => i % 4 !== 3 && v > 0); };
    let a = 33, b = 37;
    while (b - a > 0.0005) { const m = (a + b) / 2; if (lit(m)) a = m; else b = m; }
    const { first, last } = letGo(p);
    return { lines: p.figLines, black: b * 1000, whole: (b - first) * 1000, final: (b - last) * 1000 };
  });
  console.log(`      black at ${timing.black.toFixed(0)} ms`);
  check(timing.lines === 1976, `the figure is ${timing.lines} lines`);
  check(Math.abs(timing.whole - 18262) < 2, `first line letting go to black: ${timing.whole.toFixed(0)} ms`);
  check(Math.abs(timing.final - 2026) < 2, `last line letting go to black: ${timing.final.toFixed(0)} ms`);
  let last = 38;
  while (last > 30 && (await frame(last)).lit === 0) last -= 0.25;
  check(last < 37, `last light at t = ${last} s, black after`);
  console.log('\n   t    rise   white%: centre  mid-edge  corner | inside the figure, without it / with it');
  for (const t of [4, 7, 10, 13, 16, 19]) {
    const row = await page.evaluate((time) => {
      const r = window.film.renderer, { width: w, height: h } = r.canvas;
      const shot = (l) => { r.layers = l; r.render(time); return r.readPixels(); };
      const body = shot({ field: false, figure: true });
      const without = shot({ field: true, figure: false });
      const withIt = shot({ field: true, figure: true });
      // Silhouette: the figure's lines, closed over a small neighbourhood.
      const G = 12, cols = Math.ceil(w / G), mask = new Uint8Array(cols * Math.ceil(h / G));
      for (let i = 0; i < w * h; i++) if (body[i * 4] > 127) mask[Math.floor(i / w / G) * cols + Math.floor((i % w) / G)] = 1;
      const mean = (px, inside) => {
        let s = 0, n = 0;
        for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
          if (inside(x, y)) { s += px[(y * w + x) * 4]; n++; }
        }
        return ((s / n / 255) * 100).toFixed(1).padStart(8);
      };
      const rect = (cx, cy) => (x, y) => Math.abs(x - cx) < 100 && Math.abs(y - cy) < 100;
      const inBody = (x, y) => mask[Math.floor(y / G) * cols + Math.floor(x / G)];
      return [r.timeline.riseAt(time).toFixed(2).padStart(7), ' '.repeat(8), mean(without, rect(w / 2, h / 2)),
        mean(without, rect(100, h / 2)), mean(without, rect(100, 100)), '|', mean(without, inBody), mean(withIt, inBody)].join(' ');
    }, t);
    console.log(t.toFixed(1).padStart(5), row);
  }
}

async function saveFrames(page, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const fps = Number(arg('fps', 60));
  const from = Math.round(Number(arg('from', 0)) * fps), to = Math.round(Number(arg('to', 38)) * fps);
  await page.evaluate((h) => window.film.renderer.setHeight(h), Number(arg('height', 1080)));
  for (let i = from; i < to; i++) {
    const data = await page.evaluate((t) => {
      window.film.renderer.render(t);
      return window.film.renderer.canvas.toDataURL('image/png').split(',')[1];
    }, i / fps);
    fs.writeFileSync(path.join(dir, `f_${String(i).padStart(5, '0')}.png`), Buffer.from(data, 'base64'));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
