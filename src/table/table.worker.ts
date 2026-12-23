import { photograph, type Shot } from './engine';
import { SCENES, type SceneName } from './scenes';

addEventListener('message', ({ data }: MessageEvent<{ name: SceneName; shot: Shot }>) => {
  try {
    const photo = photograph(data.shot, SCENES[data.name]);
    postMessage(photo, { transfer: [photo] });
  } catch (e) { postMessage(String(e)); }
});
