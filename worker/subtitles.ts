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

/** Unsure what it heard, Whisper parrots the word list: "P-frame, P-frame, delta". One word alone may be real. */
function isPromptEcho(text: string, words: Words) {
  let rest = ` ${plain(text).replace(/ /g, '  ')} `, found = 0; // doubled spaces, so neighbours can both match
  for (const term of words.terms.map(plain).filter(Boolean).sort((x, y) => y.length - x.length)) {
    const parts = rest.split(` ${term.replace(/ /g, '  ')} `);
    found += parts.length - 1;
    rest = parts.join(' ');
  }
  return found > 1 && !rest.trim();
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

/** Words, or single characters in Chinese, which has no spaces. */
const wordsOf = (s: string) => plain(s).match(/\p{Script=Han}|[^\s\p{Script=Han}]+/gu) ?? [];

/** "now, now, now, now, now, now" */
function isStuck(text: string) {
  const w = wordsOf(text);
  return w.length >= 6 && new Set(w).size / w.length <= 0.25;
}

/** Is this the same sentence with better words, rather than a different one? */
function sameSentence(heard: string, hinted: string, words: Words) {
  const a = wordsOf(heard), b = new Set(wordsOf(hinted));
  if (a.length > 2) return a.filter((w) => b.has(w)).length / a.length >= 0.3;
  return words.terms.some((t) => ` ${plain(hinted)} `.includes(` ${plain(t)} `)); // too short to compare
}

function clean(out: Transcript) {
  const segments = out.segments?.length ? out.segments : [{ text: out.text }];
  return segments
    .filter((s) => plain(s.text ?? '') && !isMadeUp(s.text!) && !isStuck(s.text!) && (s.compression_ratio ?? 0) <= 2.4) // 2.4: the same words over and over
    .map((s) => s.text!.trim()).join(' ').normalize('NFC');
}

/**
 * `hinted` is the same clip transcribed with your word list. The list helps with real speech, but on unclear
 * sound it brings out invented English, which no filter recognises. So the plain version decides whether
 * anybody spoke, and the hinted one only improves the wording.
 */
export function toSubtitle(heard: Transcript, words: Words, hinted?: Transcript) {
  const text = clean(heard);
  if (!text) return '';
  const better = hinted ? clean(hinted) : '';
  return applyFixes(better && !isPromptEcho(better, words) && sameSentence(text, better, words) ? better : text, words).trim();
}
