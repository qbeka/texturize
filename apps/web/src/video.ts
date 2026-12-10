// Deterministic loop export: every frame is rendered by the engine and fed to WebCodecs,
// so the file does not depend on real-time playback.
import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4Target } from 'mp4-muxer';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmTarget } from 'webm-muxer';
import type { Preset, Texturizer, Subject } from 'texturize';

export interface VideoOptions {
  format: 'mp4' | 'webm';
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Times to repeat the loop in the file. */
  repeats: number;
  onProgress?: (p: number) => void;
  subject?: Subject;
}

export function videoSupported(): boolean {
  return typeof VideoEncoder !== 'undefined';
}

export async function exportLoop(tx: Texturizer, preset: Preset, o: VideoOptions): Promise<Blob> {
  const w = o.width & ~1, h = o.height & ~1;
  const codecs = o.format === 'mp4'
    ? ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42001f']
    : ['vp09.00.41.08', 'vp09.00.31.08', 'vp8'];
  let config: VideoEncoderConfig | null = null;
  for (const codec of codecs) {
    const c: VideoEncoderConfig = { codec, width: w, height: h, bitrate: Math.round(w * h * o.fps * 0.35), framerate: o.fps, latencyMode: 'quality' };
    if (o.format === 'mp4') (c as VideoEncoderConfig & { avc: { format: 'avc' } }).avc = { format: 'avc' };
    try {
      const s = await VideoEncoder.isConfigSupported(c);
      if (s.supported) { config = c; break; }
    } catch { /* try next */ }
  }
  if (!config) throw new Error('This browser cannot encode that format');

  const isMp4 = o.format === 'mp4';
  const target = isMp4 ? new Mp4Target() : new WebmTarget();
  const muxer = isMp4
    ? new Mp4Muxer({ target: target as Mp4Target, video: { codec: 'avc', width: w, height: h }, fastStart: 'in-memory' })
    : new WebmMuxer({ target: target as WebmTarget, video: { codec: config.codec.startsWith('vp8') ? 'V_VP8' : 'V_VP9', width: w, height: h, frameRate: o.fps } });
  let err: unknown = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => (muxer as { addVideoChunk: (c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata) => void }).addVideoChunk(chunk, meta),
    error: (e) => { err = e; },
  });
  enc.configure(config);

  // render each distinct frame once, then repeat the bitmaps
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  const bitmaps: ImageBitmap[] = [];
  for (let f = 0; f < o.frames; f++) {
    const px = tx.renderPixels(preset, { width: w, height: h, frame: f, subject: o.subject });
    ctx.putImageData(new ImageData(px.data, px.width, px.height), 0, 0);
    bitmaps.push(await createImageBitmap(canvas));
    o.onProgress?.((f + 1) / o.frames * 0.5);
  }
  const total = o.frames * o.repeats;
  const dur = 1e6 / o.fps;
  for (let i = 0; i < total; i++) {
    const frame = new VideoFrame(bitmaps[i % o.frames], { timestamp: Math.round(i * dur), duration: Math.round(dur) });
    enc.encode(frame, { keyFrame: i % o.frames === 0 });
    frame.close();
    if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
    o.onProgress?.(0.5 + ((i + 1) / total) * 0.5);
    if (err) throw err;
  }
  await enc.flush();
  enc.close();
  bitmaps.forEach((b) => b.close());
  muxer.finalize();
  const buf = (target as { buffer: ArrayBuffer }).buffer;
  return new Blob([buf], { type: isMp4 ? 'video/mp4' : 'video/webm' });
}
