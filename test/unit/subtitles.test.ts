import { describe, expect, it } from 'vitest';
import { Loudness, soundsLikeVoice } from '../../src/speech/speech';
import { parseWords, promptOf, toSubtitle } from '../../worker/subtitles';

const none = parseWords('');
const say = (text: string, words = none) => toSubtitle({ text }, words);

describe('subtitles', () => {
  it('drops the lines Whisper makes up from noise', () => {
    for (const line of [
      'Hãy subscribe cho kênh La La School Để không bỏ lỡ những video hấp dẫn',
      'Hãy subscribe cho kênh Ghiền Mì Gõ Để không bỏ lỡ những video hấp dẫn',
      'Hẹn gặp lại các bạn trong những video tiếp theo.',
      'Cảm ơn các bạn đã theo dõi và hẹn gặp lại.',
      'Thanks for watching!', "Don't forget to subscribe.", '谢谢大家的观看', '请不吝点赞 订阅 转发',
      ' ... ',
    ].map((l) => l.normalize('NFD'))) expect(say(line), line).toBe('');
  });

  it('keeps what people really say', () => {
    for (const line of ['Thì mình chế lại cái subtitle gì đấy', 'Cảm ơn bạn', 'Hẹn gặp lại nhé', 'Mình đăng ký môn này rồi', 'Thank you, I was watching the lecture', '我今天在学习线性代数']) expect(say(line)).toBe(line);
  });

  it('drops only the made-up part, and endless repetition', () => {
    expect(toSubtitle({ segments: [{ text: ' Xin chào. ' }, { text: 'Hãy subscribe cho kênh La La School' }, { text: 'a a a a', compression_ratio: 5 }] }, none)).toBe('Xin chào.');
  });

  it('uses your own words as a hint and to correct what it mishears', () => {
    const words = parseWords('Tailscale\ntên lét = Tailscale\n\n = \nC++\n线性怠数=线性代数\nHono');
    expect(words.terms).toEqual(['Tailscale', 'C++', '线性代数', 'Hono']);
    expect(promptOf(words)).toBe('Tailscale, C++, 线性代数, Hono.');
    expect(promptOf(none)).toBeUndefined();
    expect(say('Mình cài Tên  lét xong, tên létx thì không', words)).toBe('Mình cài Tailscale xong, tên létx thì không');
    expect(say('我在学习线性怠数', words)).toBe('我在学习线性代数');
    expect(say('$& a.b', parseWords('a.b = $&'))).toBe('$& $&');
  });

  it('drops the word list when it is read back, but not one word of it', () => {
    const words = parseWords('Tailscale\nP-frame\npredict frame');
    const both = (heard: string, hinted: string) => toSubtitle({ text: heard }, words, { text: hinted });
    expect(both('cái này và kia', 'P-frame, P-frame, P-frame, predict frame.')).toBe('cái này và kia');
    expect(both('Tên lét', 'Tailscale')).toBe('Tailscale');
    expect(both('hôm nay học pê phem nhé', 'hôm nay học P-frame nhé')).toBe('hôm nay học P-frame nhé');
    // Nobody spoke, according to the version without hints: then invented English doesn't count either.
    expect(both('Hãy subscribe cho kênh La La School', 'Thank you very much.')).toBe('');
    expect(both('', 'P-frame')).toBe('');
    // The hint sent it off into another language.
    expect(both('Ừ, bài này khó.', 'No, I guess I saw.')).toBe('Ừ, bài này khó.');
  });

  it('drops one word over and over, but not ordinary repetition', () => {
    expect(say('Now, now, now, now, now, now, now, now.')).toBe('');
    expect(say('Ước, ớt, ớt, ớt, ớt, ớt, ớt, ớt.')).toBe('');
    for (const line of ['đúng rồi, đúng rồi', 'mình học bài, mình học bài, mình học bài đến tối', '我今天在学习线性代数，今天学习']) expect(say(line)).toBe(line);
  });
});

describe('telling a voice from a noise', () => {
  const RATE = 16_000;
  const make = (f: (i: number) => number) => Float32Array.from({ length: 1365 }, (_, i) => f(i));
  let seed = 1;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
  // A buzz at a voice's pitch with a few overtones, over some background noise.
  const voice = (pitch: number) => make((i) => [1, 2, 3, 5, 8].reduce((s, k) => s + Math.sin((2 * Math.PI * pitch * k * i) / RATE) / k, 0) * 0.1 + random() * 0.02);
  it('hears low and high voices', () => { for (const p of [90, 140, 220, 330]) expect(soundsLikeVoice(voice(p), RATE), `${p} Hz`).toBe(true); });
  it('hears quiet talking in a quiet room, and ignores the noise of a loud one', () => {
    const quiet = new Loudness();
    const talk = Array.from({ length: 700 }, (_, i) => quiet.isLoud(i % 12 < 9 ? 0.006 : 0.0008, 85)); // a minute, with short pauses
    expect(talk.filter(Boolean).length).toBe(58 * 9 + 4);
    const fan = new Loudness();
    const hum = Array.from({ length: 700 }, () => fan.isLoud(0.008, 85));
    expect(hum.slice(350).some(Boolean)).toBe(false); // it learns the fan
    expect(fan.isLoud(0.03, 85)).toBe(true); // and still hears you over it
  });
  it('ignores hiss and key taps', () => {
    expect(soundsLikeVoice(make(() => random() * 0.1), RATE)).toBe(false);
    expect(soundsLikeVoice(make((i) => (i > 400 ? random() * 0.5 * Math.exp(-(i - 400) / 260) : 0)), RATE)).toBe(false);
  });
});
