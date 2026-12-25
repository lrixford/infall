// Final render: headless Chromium draws each frame at a fixed step and ffmpeg encodes it.
//   npm run export -- --out out/film.mp4 [--seed N] [--crf 12] [--height 1080] [--fps 60]
// The height and the width it gives must be even, and fps whole.
// The film is split into parts that can be rendered side by side (--jobs, default 3) and are
// then joined without re-encoding. An interrupted run resumes from its finished parts.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { arg, openFilm } = require('./open.cjs');

const out = path.resolve(arg('out', 'out/film.mp4'));
const seed = arg('seed', null), crf = arg('crf', '12');
const height = Number(arg('height', 1080)), fps = Number(arg('fps', 60));
const PART_SECONDS = 1;

async function renderPart(page, width, from, to, file) {
  // Frames travel as raw 8-bit grey: the film has no colour, and noise makes PNG slow.
  const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray',
    '-s', `${width}x${height}`, '-framerate', fps, '-i', '-',
    '-vf', 'vflip,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', crf, '-threads', '2',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-f', 'mp4', `${file}.tmp`], { stdio: ['pipe', 'inherit', 'inherit'] });
  const closed = once(ffmpeg, 'close');
  ffmpeg.stdin.on('error', () => {}); // reported through the exit code instead
  for (let i = from; i < to; i++) {
    const data = await page.evaluate((t) => {
      const { renderer } = window.film;
      renderer.render(t);
      const px = renderer.readPixels(), grey = new Uint8Array(px.length / 4);
      for (let j = 0; j < grey.length; j++) grey[j] = px[j * 4];
      let text = '';
      for (let j = 0; j < grey.length; j += 32766) text += btoa(String.fromCharCode(...grey.subarray(j, j + 32766)));
      return text;
    }, i / fps);
    // The callback also fires, with an error, if ffmpeg has gone; its exit code then says why.
    if (await new Promise((done) => ffmpeg.stdin.write(Buffer.from(data, 'base64'), done))) break;
  }
  ffmpeg.stdin.end();
  const [code] = await closed;
  if (code !== 0) throw new Error(`ffmpeg failed on ${file}`);
  fs.renameSync(`${file}.tmp`, file);
}

async function main() {
  // Parts are only reused for the same build and settings.
  const assets = path.join(__dirname, '../dist/assets');
  const build = fs.readdirSync(assets).sort().join('+').replace(/[^\w+-]/g, '');

  const queue = [];
  let duration, dir, tags;
  const worker = async () => {
    const { browser, page } = await openFilm();
    try {
      const size = await page.evaluate(([h, s]) => {
        const { renderer, params, tags } = window.film;
        renderer.setHeight(h);
        if (s !== null && params.seed !== Number(s)) { params.seed = Number(s); renderer.rebuild(); }
        return { width: renderer.canvas.width, duration: params.duration, seed: params.seed, tags };
      }, [height, seed]);
      if (duration === undefined) {
        ({ duration, tags } = size);
        dir = `${out}.parts/${build}-${size.seed}-${crf}-${height}-${fps}`;
        fs.mkdirSync(dir, { recursive: true });
        for (let s = 0; s < duration; s += PART_SECONDS) queue.push(s);
      }
      while (queue.length) {
        const s = queue.shift(), file = path.join(dir, `${String(s).padStart(4, '0')}.mp4`);
        if (fs.existsSync(file)) continue;
        await renderPart(page, size.width, s * fps, Math.min(s + PART_SECONDS, duration) * fps, file);
        console.log(`rendered ${s} to ${s + PART_SECONDS} s`);
      }
    } finally {
      await browser.close();
    }
  };
  await Promise.all(Array.from({ length: Number(arg('jobs', 3)) }, worker));

  const parts = fs.readdirSync(dir).filter((f) => f.endsWith('.mp4')).sort();
  fs.writeFileSync(path.join(dir, 'list.txt'), parts.map((f) => `file '${f}'`).join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', path.join(dir, 'list.txt'),
    '-c', 'copy', ...Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]),
    '-movflags', '+faststart', out], { stdio: 'inherit' });

  const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v',
    '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', out]).toString().replace(/\D/g, ''));
  if (frames !== duration * fps) {
    throw new Error(`${frames} frames, expected ${duration * fps}. Delete ${dir} and run again.`);
  }
  fs.rmSync(`${out}.parts`, { recursive: true });
  console.log(`${out}: ${frames} frames, ${(fs.statSync(out).size / 1e6).toFixed(0)} MB`);
}

main().catch((e) => { console.error(e); process.exit(1); });
