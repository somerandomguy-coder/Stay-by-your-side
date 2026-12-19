// Speech to subtitles. While the mic is on, detect speech in the browser, cut it into clips of up
// to 30 seconds, and send each clip once. The server keeps only the text; audio is never stored.
import { SPEECH_MAX_CLIP_MS } from '../../shared/limits';

const RATE = 16_000;
const THRESHOLD = 0.012; // RMS level that counts as speech
const END_SILENCE_MS = 900;
const MIN_SPEECH_MS = 500;

export interface Clip { wav: ArrayBuffer; durationMs: number; startedAt: number }

export class SpeechDetector {
  private ctx: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private speaking = false;
  private speechMs = 0;
  private silenceMs = 0;
  private startedAt = 0;
  onClip: (c: Clip) => void = () => {};
  onLevel: (speaking: boolean) => void = () => {};

  start(track: MediaStreamTrack) {
    this.ctx = new AudioContext();
    // Created after the mic permission prompt, so it may start suspended; the earlier click allows resuming.
    void this.ctx.resume();
    this.src = this.ctx.createMediaStreamSource(new MediaStream([track]));
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    const inRate = this.ctx.sampleRate;
    this.node.onaudioprocess = (e) => {
      const data = e.inputBuffer.getChannelData(0);
      const ms = (data.length / inRate) * 1000;
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const loud = Math.sqrt(sum / data.length) > THRESHOLD;
      if (loud && !this.speaking) { this.speaking = true; this.startedAt = Date.now() - ms; this.chunks = []; this.speechMs = 0; this.silenceMs = 0; this.onLevel(true); }
      if (!this.speaking) return;
      this.chunks.push(downsample(data, inRate, RATE));
      this.speechMs += ms;
      this.silenceMs = loud ? 0 : this.silenceMs + ms;
      if (this.silenceMs >= END_SILENCE_MS || this.speechMs >= SPEECH_MAX_CLIP_MS - 200) this.finish();
    };
    this.src.connect(this.node);
    this.node.connect(this.ctx.destination); // needed for onaudioprocess to fire; output stays silent
  }

  private finish() {
    this.speaking = false;
    this.onLevel(false);
    const voiced = this.speechMs - this.silenceMs;
    const chunks = this.chunks;
    this.chunks = [];
    if (voiced < MIN_SPEECH_MS) return;
    const pcm = concat(chunks);
    this.onClip({ wav: encodeWav(pcm, RATE), durationMs: Math.round((pcm.length / RATE) * 1000), startedAt: this.startedAt });
  }

  stop() {
    if (this.speaking) this.finish();
    this.node?.disconnect();
    this.src?.disconnect();
    void this.ctx?.close();
    this.ctx = null;
  }
}

function downsample(data: Float32Array, from: number, to: number) {
  if (from === to) return new Float32Array(data);
  const ratio = from / to;
  const out = new Float32Array(Math.floor(data.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio), end = Math.min(data.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = start; j < end; j++) s += data[j];
    out[i] = s / Math.max(1, end - start);
  }
  return out;
}

function concat(chunks: Float32Array[]) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** 16 kHz mono 16-bit WAV: the format to try first with Whisper. */
export function encodeWav(pcm: Float32Array, rate: number) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return buf;
}
