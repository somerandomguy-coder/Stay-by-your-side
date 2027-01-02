// Our days: everyone who studied on a day that is over, in half a minute. The sky follows the clock, and a
// friend's window lights up while they were studying.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { addDays, localParts } from '../../shared/day';
import { WEEK_DAYS, type Language } from '../../shared/limits';
import type { PastDay, PastMinutes } from '../../shared/protocol';
import { api, ApiFailure } from '../api';
import type { translator } from '../i18n';
import { gridRects, tall } from '../room/layout';
import { css, isNight, skyAt } from './sky';
import { Stills } from './stills';
import { makeShow, marks, type Show } from './timeline';

const WEEK = 'week';
const AHEAD = 120; // moments to fetch before they're needed: 12 seconds
const AHEAD_DECODED = 4;
const SLOW_MS = 600; // say that it's loading only when it takes longer than this

interface Props {
  roomId: string; today: string; timezone: string; meId: string; lang: Language;
  t: ReturnType<typeof translator>['t']; duration: (ms: number) => string; onClose: () => void;
}

export function OurDays(p: Props) {
  const { t, roomId, today } = p;
  const dialog = useRef<HTMLDialogElement>(null);
  const [days, setDays] = useState<PastDay[] | null>(null);
  const [pick, setPick] = useState('');
  const [minutes, setMinutes] = useState<Record<string, PastMinutes>>({});
  const [error, setError] = useState('');

  useEffect(() => { dialog.current?.showModal(); }, []);
  const explain = (e: unknown) => setError(e instanceof ApiFailure && e.status === 507 ? t('daysLimit') : t('errGeneric'));
  const load = async () => {
    try {
      const { days } = await api.days(roomId);
      setDays(days);
      setMinutes({});
      setPick((was) => (days.some((d) => d.dayKey === was) || (was === WEEK && days.length) ? was : days[0]?.dayKey ?? ''));
    } catch (e) { explain(e); }
  };
  useEffect(() => { void load(); }, [roomId]);

  const week = useMemo(() => (days ?? []).filter((d) => d.dayKey >= addDays(today, -WEEK_DAYS)), [days, today]);
  const keys = useMemo(() => (pick === WEEK ? week.map((d) => d.dayKey).reverse() : pick ? [pick] : []), [pick, week]);
  useEffect(() => {
    const missing = keys.filter((k) => !minutes[k]);
    if (!missing.length) return;
    let gone = false;
    Promise.all(missing.map((k) => api.day(roomId, k))).then((got) => {
      if (!gone) setMinutes((m) => ({ ...m, ...Object.fromEntries(got.map(({ day }) => [day.dayKey, day])) }));
    }).catch((e) => { if (!gone) explain(e); });
    return () => { gone = true; };
  }, [keys, minutes, roomId]);
  const show = useMemo(() => (keys.length && keys.every((k) => minutes[k]) ? makeShow(keys.map((k) => minutes[k])) : null), [keys, minutes]);

  const nameOf = (key: string, how: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(p.lang, { ...how, timeZone: 'UTC' }).format(new Date(key + 'T00:00:00Z'));
  const studied = (days ?? []).filter((d) => keys.includes(d.dayKey));
  const total = studied.reduce((n, d) => n + d.people.reduce((m, x) => m + x.recordedMs, 0), 0);
  const mine = pick !== WEEK && studied[0]?.people.some((x) => x.id === p.meId);
  const leave = async () => {
    if (!confirm(t('confirmDelete'))) return;
    try { await api.deleteReel(roomId, p.meId, pick); await load(); } catch (e) { explain(e); }
  };

  return (
    <dialog ref={dialog} className="days" aria-label={t('ourDays')} onClose={p.onClose}>
      <header className="days-head">
        <h2>{t('ourDays')}</h2>
        {!!days?.length && <div className="days-pick" role="group" aria-label={t('whichDay')}>
          {week.length > 1 && <button aria-pressed={pick === WEEK} onClick={() => setPick(WEEK)}>{t('lastWeek')}</button>}
          {days.map((d) => (
            <button key={d.dayKey} aria-pressed={pick === d.dayKey} onClick={() => setPick(d.dayKey)}>
              {d.dayKey === addDays(today, -1) ? t('yesterday') : nameOf(d.dayKey, { weekday: 'short', day: 'numeric', month: 'short' })}
            </button>
          ))}
        </div>}
        <button className="days-close" aria-label={t('close')} title={t('close')} onClick={() => dialog.current?.close()}>×</button>
      </header>
      {error ? <p className="days-note" role="alert">{error}</p>
        : days && !days.length ? <p className="days-note">{t('noDaysYet')}</p>
          : show && !show.moments.length ? <p className="days-note">{t('noDaysYet')}</p>
            : show && <Player key={keys.join()} show={show} {...p} onRefused={() => setError(t('daysLimit'))}
              titleOf={(day) => nameOf(day, { weekday: 'long', day: 'numeric', month: 'long' })}
              shortOf={(day) => nameOf(day, { weekday: 'short' })}
              studied={t(show.people.length === 1 ? 'onePerson' : 'peopleTogether', { n: show.people.length, time: p.duration(total) })}
              extra={mine ? <button className="days-leave" onClick={() => void leave()}>{t('deleteThatDay')}</button> : null} />}
    </dialog>
  );
}

/** 09:02 reads better as 09:00, but 07:30 stays 07:30. */
const toHour = (at: number, tz: string) => { const { minute } = localParts(at, tz); return minute < 5 ? at - minute * 60_000 : at; };

function Player({ show, roomId, timezone, lang, t, onRefused, titleOf, shortOf, studied, extra }: Props & {
  show: Show; onRefused: () => void; titleOf: (day: string) => string; shortOf: (day: string) => string; studied: string; extra: React.ReactNode;
}) {
  const { people, moments } = show;
  const calm = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(!calm);
  const [slow, setSlow] = useState(false);
  const pos = useRef(0), held = useRef(false), going = useRef(playing);
  going.current = playing;
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const refused = useRef(onRefused);
  refused.current = onRefused;

  useEffect(() => {
    const stills = new Stills(roomId, Math.max(60, people.length * (AHEAD_DECODED + 3)));
    const drawn: string[] = [];
    let last = performance.now(), asked = -Infinity, waitingSince = 0, raf = 0;
    const here = (i: number) => moments[i].who.every((id) => !id || stills.has(id));

    const draw = (i: number, into: number) => people.forEach((_, k) => {
      const canvas = canvases.current[k], id = moments[i].who[k], nextId = moments[i + 1]?.who[k];
      if (!canvas || !id) return;
      const now = stills.picture(id);
      if (!now) return; // keep the last picture until this one is there
      // The next minute fades in over the last part of this one.
      const fade = calm || !nextId ? 0 : Math.max(0, (into - 0.55) / 0.45);
      const next = fade && nextId ? stills.picture(nextId) : null;
      const what = `${id} ${next ? fade.toFixed(2) : 0}`;
      if (drawn[k] === what) return;
      drawn[k] = what;
      const ctx = canvas.getContext('2d')!;
      const fill = (b: ImageBitmap) => {
        const size = Math.max(canvas.width / b.width, canvas.height / b.height), w = b.width * size, h = b.height * size;
        ctx.drawImage(b, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      };
      ctx.globalAlpha = 1;
      fill(now);
      if (next) { ctx.globalAlpha = fade; fill(next); }
    });

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      let i = Math.min(moments.length - 1, Math.floor(pos.current));
      if (now - asked > 200) {
        asked = now;
        stills.want(moments.slice(i, i + AHEAD).flatMap((m) => m.who.flatMap((id) => (id ? [{ day: m.day, id }] : []))));
        if (stills.failed === 507) refused.current();
      }
      for (let k = i; k <= Math.min(moments.length - 1, i + AHEAD_DECODED); k++) for (const id of moments[k].who) if (id) stills.picture(id);
      const ready = here(i) && (i + 1 >= moments.length || here(i + 1));
      if (ready) { waitingSince = 0; setSlow(false); }
      else if (!waitingSince) waitingSince = now;
      else if (now - waitingSince > SLOW_MS) setSlow(true);
      if (going.current && !held.current && ready) {
        pos.current = Math.min(pos.current + dt * show.perSecond, i + 1);
        if (pos.current >= moments.length) { pos.current = moments.length - 1; setPlaying(false); }
        i = Math.min(moments.length - 1, Math.floor(pos.current));
      }
      setStep(i);
      draw(i, pos.current - i);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); stills.close(); };
  }, [show, roomId, calm]);

  const atEnd = step === moments.length - 1;
  const toggle = () => {
    if (!playing && atEnd) pos.current = 0;
    setPlaying(!playing);
  };

  const m = moments[Math.min(step, moments.length - 1)];
  const clock = useMemo(() => new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timezone }), [lang, timezone]);
  const hour = (at: number) => { const x = localParts(at, timezone); return x.hour + x.minute / 60; };
  const sky = skyAt(hour(m.at));

  const stage = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, track: 600 });
  useEffect(() => {
    const look = () => setSize({ w: stage.current!.clientWidth, h: stage.current!.clientHeight, track: track.current!.clientWidth });
    const ro = new ResizeObserver(look);
    ro.observe(stage.current!); ro.observe(track.current!);
    return () => ro.disconnect();
  }, []);
  const rects = gridRects(people.length, size.w, size.h, 960);
  const labels = useMemo(() => marks(show, (at) => localParts(at, timezone).hour, 60 / Math.max(120, size.track)), [show, timezone, size.track]);
  const week = moments[0].day !== moments[moments.length - 1].day;

  return (
    <div className="days-show" style={{ '--sky-top': css(sky.top), '--sky-low': css(sky.low) } as CSSProperties}
      onKeyDown={(e) => { if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); toggle(); } }}>
      <div className="days-stage" ref={stage}>
        {people.map((person, k) => (
          <figure key={person.id} className="window" data-lit={!!m.who[k]} style={rects[k] && { left: rects[k].x, top: rects[k].y, width: rects[k].w, height: tall(rects[k].w) }}>
            <canvas width={640} height={360} ref={(c) => { canvases.current[k] = c; }} />
            <figcaption>{person.name}</figcaption>
          </figure>
        ))}
        {slow && <p className="days-loading" role="status">{t('gettingPictures')}</p>}
      </div>
      <footer className="days-foot">
        <div className="days-now">
          <button className="days-play" aria-label={playing ? t('pause') : atEnd ? t('playAgain') : t('play')} title={playing ? t('pause') : atEnd ? t('playAgain') : t('play')} onClick={toggle}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={playing ? 'M7 5h3.500v14H7zM13.500 5H17v14h-3.500z' : 'M8 4.500v15l12-7.500z'} /></svg>
          </button>
          <time className="days-clock">{clock.format(m.at)}</time>
          <p><strong>{titleOf(m.day)}</strong><span>{studied}</span></p>
          {extra}
        </div>
        <div className={`days-line ${people.length > 6 ? 'many' : ''}`}>
          <div className="days-names" aria-hidden="true">{people.map((x) => <span key={x.id}>{x.name}</span>)}</div>
          <div className="days-track" ref={track} data-night={isNight(hour(m.at))}>
            <div className="days-rows" aria-hidden="true">
              {show.there.map((runs, k) => (
                <div key={people[k].id}>{runs.map(([a, b]) => <i key={a} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />)}</div>
              ))}
            </div>
            <input type="range" min={0} max={moments.length - 1} value={step} aria-label={t('timeOfDay')} aria-valuetext={`${titleOf(m.day)}, ${clock.format(m.at)}`}
              onPointerDown={() => { held.current = true; }} onPointerUp={() => { held.current = false; }} onPointerCancel={() => { held.current = false; }}
              onChange={(e) => { pos.current = Number(e.target.value); setStep(pos.current); }} />
            <div className="days-marks" aria-hidden="true">
              {labels.map((l) => <span key={l.x} style={{ left: `${l.x * 100}%` }}>{week ? shortOf(l.day) : clock.format(toHour(l.at, timezone))}</span>)}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
