// Turning what Whisper returns into subtitles. Given noise instead of speech, Whisper makes up lines it
// learned from online video ("subscribe to the channel"), so those have to be recognised and dropped.
import { MAX_WORDS_CHARS } from '../shared/limits';

export interface Transcript {
  text?: string;
  segments?: { text?: string; compression_ratio?: number }[]; // it also scores "nobody spoke", but always 0
}

export interface Words { terms: string[]; fixes: { from: string; to: string }[] }

const plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Your own word list: one per line, either `Tailscale` or, for something it keeps mishearing, `tên lét = Tailscale`. */
export function parseWords(raw: string): Words {
  const words: Words = { terms: [], fixes: [] };
  for (const line of raw.normalize('NFC').slice(0, MAX_WORDS_CHARS).split('\n')) {
    const at = line.indexOf('=');
    const from = at < 0 ? '' : line.slice(0, at).trim();
    const term = line.slice(at + 1).trim();
    if (!term) continue;
    if (!words.terms.includes(term)) words.terms.push(term);
    if (from) words.fixes.push({ from, to: term });
  }
  return words;
}

/** Whisper leans towards words it sees here. */
export const promptOf = (words: Words) => (words.terms.length ? `${words.terms.join(', ')}.` : undefined);

const MADE_UP = [
  // Vietnamese
  /subscribe cho kênh/, /đăng ký kênh/, /ghiền mì gõ/, /la la school/, /bỏ lỡ những video/,
  /hẹn gặp lại các bạn trong (những )?video/, /cảm ơn (các bạn|quý vị)( đã)? (theo dõi|xem|lắng nghe)/,
  // English
  /^(thanks|thank you)( so much| very much)? for watching/, /(like and|please|forget to) subscribe/, /subtitles by/, /amara org/,
  // Chinese
  /(谢谢|感谢)(大家)?(的)?(观看|收看)/, /謝謝觀看/, /(请|請)不吝点赞/, /字幕(由|志愿者|製作|制作)/, /明镜与点点/,
];

export function isMadeUp(text: string) {
  const p = plain(text);
  return MADE_UP.some((r) => r.test(p));
}

/** With nothing to hear, Whisper sometimes reads the word list back. One word may be real; several in list order aren't. */
function isPromptEcho(text: string, words: Words) {
  const p = plain(text);
  return words.terms.length > 1 && plain(words.terms.join(' ')).includes(p) && words.terms.filter((t) => ` ${p} `.includes(` ${plain(t)} `)).length > 1;
}

function applyFixes(text: string, words: Words) {
  for (const { from, to } of words.fixes) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    // Whole words only, except in Chinese, which has no spaces between words.
    const whole = /\p{Script=Han}/u.test(from) ? escaped : `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`;
    text = text.replace(new RegExp(whole, 'giu'), () => to);
  }
  return text;
}

export function toSubtitle(out: Transcript, words: Words) {
  const segments = out.segments?.length ? out.segments : [{ text: out.text }];
  const kept = segments.filter((s) => {
    const text = s.text ?? '';
    if (!plain(text) || isMadeUp(text) || isPromptEcho(text, words)) return false;
    return (s.compression_ratio ?? 0) <= 2.4; // the same words over and over
  });
  return applyFixes(kept.map((s) => s.text!.trim()).join(' ').normalize('NFC'), words).trim();
}
