import type { Renderer } from './renderer';
import { TAGS } from './tags';
import { REF_HEIGHT, type Params } from './params';

const BITRATE = 60_000_000; // shaking hairlines are close to noise, the worst case for a codec

/**
 * Render the film to an MP4 at a fixed step, never from the clock.
 * Needs a browser with a WebCodecs H.264 encoder; otherwise use `npm run export`.
 */
export async function exportMp4(
  renderer: Renderer, p: Params, onProgress: (done: number, total: number) => void,
): Promise<Blob> {
  const { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } = await import('mediabunny');
  renderer.setHeight(REF_HEIGHT);
  const { canvas } = renderer;
  if (!(await canEncodeVideo('avc', { width: canvas.width, height: canvas.height, bitrate: BITRATE }))) {
    throw new Error('This browser cannot encode H.264. Use Chrome or Edge, or run: npm run export');
  }
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: BITRATE });
  output.addVideoTrack(source, { frameRate: p.fps });
  output.setMetadataTags({
    title: TAGS.title,
    artist: TAGS.artist,
    raw: { '©day': TAGS.date, cprt: TAGS.copyright }, // MP4 atom names for date and copyright
  });
  await output.start();
  const total = Math.round(p.duration * p.fps);
  try {
    for (let i = 0; i < total; i++) {
      renderer.render(i / p.fps);
      await source.add(i / p.fps, 1 / p.fps, { keyFrame: i % p.fps === 0 });
      onProgress(i + 1, total);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel(); // frees the encoder
    throw error;
  }
  return new Blob([target.buffer!], { type: 'video/mp4' });
}
