// Speech to subtitles. While the mic is on, detect speech in the browser, cut it into clips of up
// to 30 seconds, and send each clip once. The server keeps only the text; audio is never stored.
import { SPEECH_MAX_CLIP_MS } from '../../shared/limits';

const RATE = 16_000;
const END_SILENCE_MS = 900;
const MIN_VOICE_MS = 200; // how much of a clip must sound like a voice, not just be loud
const KEEP_SILENCE_MS = 300;

export interface Clip { wav: ArrayBuffer; durationMs: number; startedAt: number }

/**
 * How loud counts as "someone may be talking": well above the room's own noise, within limits. Set too
 * high, quiet talking is cut into scraps, and Whisper turns scraps into made-up lines.
 */
export class Loudness {
  private noise = QUIETEST;
  isLoud(rms: number, ms: number) {
    // Falls at once in every pause, and doubles every 10 seconds without one.
    this.noise = Math.max(QUIETEST, Math.min(rms, this.noise * 2 ** (ms / 10_000)));
    return rms > Math.min(LOUD_MAX, Math.max(LOUD_MIN, this.noise * 3));
  }
}
const QUIETEST = 0.0005;
const LOUD_MIN = 0.004, LOUD_MAX = 0.012;

export class SpeechDetector {
  private ctx: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private loudness = new Loudness();
  private speaking = false;
  private clipMs = 0;
  private voiceMs = 0;
  private before: Float32Array | null = null; // the moment before it got loud, so a word's start isn't cut off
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
      const loud = this.loudness.isLoud(Math.sqrt(sum / data.length), ms);
      const chunk = downsample(data, inRate, RATE);
      if (loud && !this.speaking) {
        this.speaking = true;
        this.chunks = this.before ? [this.before] : [];
        this.clipMs = this.before ? ms : 0;
        this.startedAt = Date.now() - ms - this.clipMs;
        this.voiceMs = this.silenceMs = 0;
        this.onLevel(true);
      }
      this.before = chunk;
      if (!this.speaking) return;
      this.chunks.push(chunk);
      this.clipMs += ms;
      if (loud && soundsLikeVoice(chunk, RATE)) this.voiceMs += ms;
      this.silenceMs = loud ? 0 : this.silenceMs + ms;
      if (this.silenceMs >= END_SILENCE_MS || this.clipMs >= SPEECH_MAX_CLIP_MS - 200) this.finish();
    };
    this.src.connect(this.node);
    this.node.connect(this.ctx.destination); // needed for onaudioprocess to fire; output stays silent
  }

  private finish() {
    this.speaking = false;
    this.onLevel(false);
    const extra = Math.max(0, this.silenceMs - KEEP_SILENCE_MS);
    const pcm = concat(this.chunks);
    this.chunks = [];
    if (this.voiceMs < MIN_VOICE_MS) return; // typing, a chair, a cough
    this.send(pcm.subarray(0, pcm.length - Math.floor((extra / 1000) * RATE)));
  }

  private send(pcm: Float32Array) {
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

/**
 * Voices repeat themselves 70 to 400 times a second (their pitch); typing, taps and rustling don't.
 * A steady hum does too, so the server's own speech filter still has a job.
 */
export function soundsLikeVoice(raw: Float32Array, rate: number) {
  const x = raw.map((v, i) => v - 0.7 * (raw[i - 1] ?? v)); // take out rumble, which would look like a slow repeat
  const from = Math.floor(rate / 400), to = Math.ceil(rate / 70);
  const n = x.length - to;
  if (n <= 0) return false;
  let best = 0;
  for (let lag = from; lag <= to; lag++) {
    let same = 0, a = 0, b = 0;
    for (let i = 0; i < n; i++) { same += x[i] * x[i + lag]; a += x[i] * x[i]; b += x[i + lag] * x[i + lag]; }
    best = Math.max(best, same / (Math.sqrt(a * b) || 1));
  }
  return best > 0.35;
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
