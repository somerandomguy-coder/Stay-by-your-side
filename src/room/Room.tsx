import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { daysBetween } from '../../shared/day';
import { BREAK_EMOJI, MIN_DAY_MS, type BreakStatus, type Language } from '../../shared/limits';
import type { Me, MemberState, RoomInfo, RoomState } from '../../shared/protocol';
import { api } from '../api';
import { BreakScene } from '../breaks/BreakScene';
import { blurTrack } from '../camera/blur';
import { translator } from '../i18n';
import { Live } from '../live/live';
import { LiveTile } from '../live/LiveTile';
import { ReelTile } from '../playback/ReelTile';
import { frameMethod, Recorder } from '../recorder/recorder';
import type { UploadState } from '../recorder/queue';
import { SpeechDetector } from '../speech/speech';
import { OurDays } from '../together/OurDays';
import { DriftReminder, DriftTag, nameOf, NamesNote, ScreenBadge, ScreenPanel } from '../screen/OnScreen';
import { notifyDrift, useOnScreen } from '../screen/useOnScreen';
import { makeTimelapse } from '../timelapse';
import { drawThumbnail } from '../thumbnail';
import { FullBar, LanguageSelect, LookPicker, roomLink, TablePicker, ThemeSelect, TodayBar, type BarProps, type Panel } from './Bars';
import { CompanyList, CompanyNote } from './Company';
import { savedLook, savedTable, saveLook, saveTable, type Look } from './layout';
import { Lines, myWords } from './Lines';
import { badgeText, isWorking, SendingNote, useLeaveWarning, type Work } from './Sending';
import { ShareRooms } from './ShareRooms';
import { ME, Stage, type Person } from './Stage';
import { StudyTimer } from './StudyTimer';
import { useRoomSocket } from './useRoomSocket';
import { useWakeLock } from './useWakeLock';

const CAMERA: MediaTrackConstraints = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15 } };
const ALONE_AFTER_MS = 15_000; // a friend refreshing the page shouldn't stop and restart live video

export function Room({ room, me: initialMe, onLeave }: { room: RoomInfo; me: Me; onLeave: () => void }) {
  const { state, status, send, receivedAt } = useRoomSocket(room.id);
  const [lang, setLang] = useState<Language>((localStorage.getItem('sbys-lang') as Language) || initialMe.language || room.language);
  const { t, duration, ordinal } = translator(lang);

  const [studying, setStudying] = useState(false);
  const [onBreak, setOnBreak] = useState(false);
  const [breakStatus, setBreakStatus] = useState<BreakStatus>('coffee');
  const [micOn, setMicOn] = useState(false);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [mic, setMic] = useState<MediaStream | null>(null);
  const [noCamera, setNoCamera] = useState(false);
  const [upload, setUpload] = useState<UploadState>({ pending: 0, pendingMs: 0, offline: false, full: false, stuck: false });
  const [saving, setSaving] = useState(false);
  const [words, setWords] = useState({ busy: 0, saved: 0 }); // clips being turned into subtitles, and lines saved so far
  const [stopped, setStopped] = useState(false); // you studied on camera and pressed Stop
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  const [blur, setBlur] = useState(localStorage.getItem('sbys-blur') === '1');
  const [blurredCamera, setBlurredCamera] = useState<MediaStream | null>(null);
  const [tracks, setTracks] = useState<{ video?: import('../../shared/protocol').TrackRef; audio?: import('../../shared/protocol').TrackRef }>({});
  const [panel, setPanel] = useState<Panel>('none');
  const [daysOpen, setDaysOpen] = useState(false);
  const [look, setLook] = useState<Look>(savedLook);
  const [table, setTable] = useState(savedTable);
  const [selfInGrid, setSelfInGrid] = useState(localStorage.getItem('sbys-self-in-grid') === '1');

  // What's on your screen, from the browser extension. The names stay in this page, except what you drifted to, if you let friends see.
  const screenWatch = useOnScreen({
    studying: studying && !onBreak, looking: panel === 'screen',
    notify: (names) => notifyDrift(t('driftedTitle'), t('drifted', { name: names.map((n) => nameOf(n, t)).join(', ') })),
  });

  const stateRef = useRef<RoomState | null>(null);
  stateRef.current = state;
  const sessionDay = useRef('');
  if (state) sessionDay.current = state.me.sessionDay;

  // ---------- recorder, live video ----------

  // Created in an effect (not useMemo) so React's dev-mode double mount can't leave it stopped.
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  useEffect(() => {
    const r = new Recorder(room.id, () => sessionDay.current || stateRef.current?.today || '');
    r.onUpload = setUpload;
    r.onSaving = setSaving;
    setRecorder(r);
    return () => { void r.stop(); r.uploader.stop(); };
  }, [room.id]);

  const live = useMemo(() => (state?.liveEnabled ? new Live(room.id) : null), [room.id, state?.liveEnabled]);
  useEffect(() => {
    if (!live) return;
    const sub = live.published.subscribe(setTracks);
    return () => { sub.unsubscribe(); live.close(); setTracks({}); };
  }, [live]);

  const hasCamera = !!camera;
  const recordingNow = studying && hasCamera && !onBreak;

  // Open the camera once when studying starts; the same track feeds live video and the recorder.
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA, audio: false });
      setCamera(stream);
      setNoCamera(false);
      recorder?.start(stream.getVideoTracks()[0], blur);
    } catch {
      setNoCamera(true); // no camera: watch live friends, unlock nothing
    }
    setStudying(true);
    setStopped(false);
    setOnBreak(false);
  };

  const stop = async () => {
    setStudying(false);
    setOnBreak(false);
    setStopped(!!camera);
    recorder?.setRunning(false);
    await recorder?.stop();
    camera?.getTracks().forEach((tr) => tr.stop());
    setCamera(null);
  };

  // Never leave the camera or mic on behind your back: release them when they're replaced, when the
  // page goes away, and when you're removed or the room is deleted while studying.
  useEffect(() => () => camera?.getTracks().forEach((tr) => tr.stop()), [camera]);
  useEffect(() => () => mic?.getTracks().forEach((tr) => tr.stop()), [mic]);
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => {
    if (status === 'removed' || status === 'deleted' || status === 'full') { setMicOn(false); void stopRef.current(); }
  }, [status]);

  useEffect(() => { recorder?.setRunning(recordingNow); }, [recorder, recordingNow]);
  useEffect(() => { recorder?.setBlur(blur); }, [recorder, blur]);
  useWakeLock(studying && hasCamera);

  // What you and your friends see. With blur on it is null until the blurred copy is ready, so the
  // clear picture is never shown or sent by accident. The recorder does its own blurring.
  useEffect(() => {
    if (!camera || !blur) return;
    const b = blurTrack(camera.getVideoTracks()[0]);
    setBlurredCamera(new MediaStream([b.track]));
    return () => { b.stop(); setBlurredCamera(null); };
  }, [camera, blur]);
  const shownCamera = blur ? blurredCamera : camera;

  // Send live video and sound only while someone is here to receive them: alone, it would cost
  // battery and bandwidth for nothing.
  const friendHere = !!state?.members.some((m) => m.online && m.id !== state.me.id);
  const [sendLive, setSendLive] = useState(false);
  useEffect(() => {
    if (friendHere) { setSendLive(true); return; }
    const timer = setTimeout(() => setSendLive(false), ALONE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [friendHere]);
  useEffect(() => { live?.setVideo(sendLive && recordingNow && shownCamera ? shownCamera.getVideoTracks()[0] : null); }, [live, sendLive, recordingNow, shownCamera]);
  useEffect(() => { live?.setAudio(sendLive && mic ? mic.getAudioTracks()[0] : null); }, [live, sendLive, mic]);

  // ---------- mic and subtitles ----------

  // Where the recording is right now: uploaded, waiting to upload, and the piece in progress.
  // Study time isn't the same thing: it counts short disconnects, and skips time spent offline.
  const recordedNow = useCallback(() => {
    const s = stateRef.current;
    return (s?.me.recordedMs ?? 0) + uploadRef.current.pendingMs + (recorder?.pieceMs() ?? 0);
  }, [recorder]);
  const recordingRef = useRef(recordingNow);
  recordingRef.current = recordingNow;

  useEffect(() => {
    if (!micOn) { setMic((m) => { m?.getTracks().forEach((tr) => tr.stop()); return null; }); return; }
    let cancelled = false;
    let detector: SpeechDetector | null = null;
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then((stream) => {
      if (cancelled) { stream.getTracks().forEach((tr) => tr.stop()); return; }
      setMic(stream);
      detector = new SpeechDetector();
      detector.onClip = (clip) => {
        const s = stateRef.current;
        if (!s || !recordingRef.current) return; // nothing to attach the words to
        // Save the line at its position in today's recording.
        const atMs = Math.max(0, recordedNow() - (Date.now() - clip.startedAt));
        setWords((w) => ({ ...w, busy: w.busy + 1 }));
        api.speech(room.id, s.me.sessionDay, atMs, clip.durationMs, clip.wav, myWords()).catch(() => { /* offline: the words are lost, the video isn't */ })
          .finally(() => setWords((w) => ({ busy: w.busy - 1, saved: w.saved + 1 })));
      };
      detector.start(stream.getAudioTracks()[0]);
    }).catch(() => setMicOn(false));
    return () => { cancelled = true; detector?.stop(); };
  }, [micOn, room.id, recordedNow]);

  // ---------- what still has to be sent ----------

  const work: Work = { saving, upload, words: words.busy };
  useLeaveWarning(recordingNow || isWorking(work)); // the current minute isn't stored anywhere yet

  // ---------- presence ----------

  const tellFriends = screenWatch.drifted && screenWatch.friendsSee;
  const driftedTo = screenWatch.friendsGet.join('\n');
  useEffect(() => {
    send({
      t: 'state', camera: studying && hasCamera, onBreak: studying && onBreak, status: onBreak ? breakStatus : null,
      mic: micOn, drifted: tellFriends, driftedTo: driftedTo ? driftedTo.split('\n') : [], recorder: studying && hasCamera, tracks: recordingNow ? tracks : { audio: tracks.audio },
    });
  }, [send, studying, hasCamera, onBreak, breakStatus, micOn, tellFriends, driftedTo, tracks, recordingNow, status]);

  // Recordings move only while you study: camera on, not on a break.
  const advancing = useCallback(() => {
    const s = stateRef.current;
    return !!s?.me.active && recordingNow;
  }, [recordingNow]);

  // ---------- who left, who we were watching ----------

  // How long we really watched each friend's live video. Being in the room together isn't enough: live
  // video may be off, or they may have left just as we arrived.
  const watchedLive = useRef(new Map<string, { ms: number; since: number | null }>());
  const [replay, setReplay] = useState<string[]>([]); // friends whose recording we asked for anyway
  const progress = useRef(new Map<string, { pos: number; ended: boolean }>());
  if (state) for (const m of state.members) {
    const w = watchedLive.current.get(m.id) ?? { ms: 0, since: null };
    const now = state.liveEnabled && m.id !== state.me.id && m.online && m.camera && !m.onBreak && !!m.tracks.video;
    if (now && w.since === null) w.since = Date.now();
    if (!now && w.since !== null) { w.ms += Date.now() - w.since; w.since = null; }
    watchedLive.current.set(m.id, w);
  }

  const full = look !== 'today';
  const friends = state?.tiles.length ?? 0;
  // Your own picture steps aside once you study, so you look at your friends rather than at yourself.
  const selfFloats = studying && look === 'meet' && friends > 0 && !selfInGrid;

  const memberOf = (id: string): MemberState | undefined => state?.members.find((m) => m.id === id);
  const serverOffset = state ? state.now - receivedAt.current : 0;

  const labelFor = (dayKey: string) => {
    if (!state) return '';
    const age = daysBetween(dayKey, state.today);
    return age <= 0 ? t('fromToday') : age === 1 ? t('fromYesterday') : t('fromDaysAgo', { n: age });
  };

  if (status === 'full') return <Notice text={t('full')} />;
  if (status === 'removed') return <Notice text={t('signedOut')} action={onLeave} />;
  if (status === 'deleted') return <Notice text={t('roomNotFound')} />;
  if (!state) return <div className="center muted">…</div>;

  const mine = state.me;
  const seenDrifting = !!memberOf(mine.id)?.drifted, seenTo = memberOf(mine.id)?.driftedTo ?? [];
  const shownKeys = new Set(state.tiles.filter((x) => x.kind === 'reel').map((x) => `${x.memberId}/${(x as { dayKey: string }).dayKey}`));

  const changeLang = (l: Language) => {
    setLang(l);
    localStorage.setItem('sbys-lang', l);
    void api.setLanguage(room.id, l);
  };

  const timer = <StudyTimer activeMs={mine.activeMs} running={mine.active} receivedAt={receivedAt.current} label={t('studiedToday')} />;
  const bar: BarProps = {
    t, studying, onBreak, hasCamera, blur, micOn, isOwner: mine.isOwner, breakStatus, setBreakStatus, setOnBreak,
    start: () => void start(), stop: () => void stop(),
    toggleBlur: () => { localStorage.setItem('sbys-blur', blur ? '0' : '1'); setBlur(!blur); },
    toggleMic: () => setMicOn((v) => !v),
    togglePanel: (p) => setPanel(panel === p ? 'none' : p),
    openDays: () => setDaysOpen(true),
  };

  const people: Person[] = [{ id: ME, name: t('you'), loose: selfFloats, light: recordingNow ? 'on' : 'off', node: <SelfTile drifted={seenDrifting} driftedTo={seenTo} stream={shownCamera} hint={studying ? '' : t('cameraHint')} name={t('you')} onBreak={onBreak} status={breakStatus} t={t}
    timer={look === 'today' ? timer : null} floats={selfFloats} /> }];
  for (const tile of state.tiles) {
    const m = memberOf(tile.memberId);
    if (!m) continue;
    const id = tile.kind === 'reel' && tile.dayKey !== state.today ? `${m.id}/${tile.dayKey}` : m.id; // someone keeps their place when they come and go
    const add = (node: React.ReactNode) => people.push({ id, name: m.name, node, light: tile.kind === 'live' ? 'on' : tile.kind === 'break' ? 'off' : 'soft' });
    if (tile.kind === 'live') {
      add(<LiveTile key={'l' + m.id} live={live} name={m.name} video={m.tracks.video} audio={m.tracks.audio} mic={m.mic}
        liveText={t('live')} note={state.liveEnabled ? undefined : t('liveOff')} drifted={m.drifted && <DriftTag to={m.driftedTo ?? []} t={t} />} />);
      continue;
    }
    if (tile.kind === 'break') {
      add(<div className="tile away" key={'b' + m.id}>
        <BreakScene name={m.name} status={m.status} startedAt={m.breakStartedAt ?? state.now} label={t('onBreak')} serverOffset={serverOffset} />
      </div>);
      continue;
    }
    const key = `${m.id}/${tile.dayKey}`;
    const p = progress.current.get(key);
    // A friend we watched live for most of their session just left: say so, rather than replaying it.
    // If we were partway through their recording before they arrived, it continues from there.
    const sawMost = (watchedLive.current.get(m.id)?.ms ?? 0) > m.todayRecordedMs / 2;
    if (tile.dayKey === state.today && sawMost && !replay.includes(m.id) && !(p && p.pos > 0 && !p.ended)) {
      add(<div className="tile" key={'left' + m.id}><div className="ending">
        {t('leftAfter', { name: m.name, time: duration(m.todayRecordedMs) })}
        <button onClick={() => setReplay([...replay, m.id])}>{t('watchAnyway')}</button>
      </div></div>);
      continue;
    }
    add(
      <ReelTile key={'r' + key} roomId={room.id} memberId={m.id} dayKey={tile.dayKey} name={m.name} label={labelFor(tile.dayKey)}
        isAdvancing={advancing} waitingText={t('waiting')} stillText={(why) => (why === 'caught-up' ? t('caughtUp', { name: m.name }) : t('playsWhileStudying'))} removeText={t('remove')}
        endNote={t('theyWillKnow', { name: m.name })}
        endText={(name, total) => t('finishedAfter', { name, time: duration(total) })}
        onRemove={() => void api.setView(room.id, m.id, tile.dayKey, 'remove')}
        onProgress={(v) => progress.current.set(key, { pos: v.positionMs, ended: v.ended })} />
    );
  }
  if (state.tiles.length === 0) people.push({ id: 'nobody', name: t('noOneYet'), node: <div className="tile empty"><div className="tile-center muted">{t('noOneYet')}{full && <ShareLink t={t} />}</div></div> });

  return (
    <div className={full ? `room full look-${look}` : 'room'}>
      <header className="room-header">
        {!full && <h1>{state.room.name}</h1>}
        <div className="badges">
          {recordingNow && <span className="badge rec">● {t('recording')}</span>}
          {mine.rank && hasCamera && <span className="badge rank">{t('rank', { n: ordinal(mine.rank) })}</span>}
          {micOn && recordingNow && <span className="badge notice">🎤 {t('subtitlesSaved')}</span>}
          {studying && !onBreak && <ScreenBadge watch={screenWatch} t={t} onClick={() => setPanel(panel === 'screen' ? 'none' : 'screen')} />}
          {(studying || !stopped) && badgeText(work, studying, t) && <span className="badge muted">{badgeText(work, studying, t)}</span>}
        </div>
        {look === 'table' && <TablePicker table={table} t={t} onChange={(next) => { saveTable(next); setTable(next); }} />}
        <LookPicker look={look} t={t} onChange={(next) => { saveLook(next); setLook(next); }} />
        {!full && <><ThemeSelect t={t} /><LanguageSelect lang={lang} onChange={changeLang} t={t} /></>}
      </header>

      <div className="notes">
        <NamesNote watch={screenWatch} t={t} />
        <DriftReminder watch={screenWatch} seen={seenDrifting} named={seenTo.length > 0} t={t} />
        {!studying && stopped && <SendingNote work={work} t={t} />}
        <CompanyNote roomId={room.id} company={mine.company} t={t} duration={duration} labelFor={labelFor} />
        {frameMethod() === 'bitmaps' && studying && <div className="warning">{t('firefoxWarning')}</div>}
        {noCamera && <div className="warning">{t('noCamera')}</div>}
      </div>

      <Stage roomId={room.id} look={look} tableStyle={table} people={people} t={t} center={look === 'table' ? timer : undefined} />

      {full
        ? <FullBar {...bar} lang={lang} changeLang={changeLang}
            info={<>{look !== 'table' && timer}<h1>{state.room.name}</h1></>}
            self={look === 'meet' && studying && friends > 0 ? { inGrid: selfInGrid, toggle: () => { localStorage.setItem('sbys-self-in-grid', selfInGrid ? '0' : '1'); setSelfInGrid(!selfInGrid); } } : undefined} />
        : <TodayBar {...bar} />}

      {daysOpen && <OurDays roomId={room.id} today={state.today} timezone={state.room.timezone} meId={mine.id} lang={lang} t={t} duration={duration} onClose={() => setDaysOpen(false)} />}

      {panel !== 'none' && <aside className="side">
      {full && <button className="side-close" aria-label={t('close')} title={t('close')} onClick={() => setPanel('none')}>×</button>}
      {panel === 'add' && (
        <section className="panel">
          <h3>{t('addRecording')}</h3>
          <p className="muted">{state.recordings.length ? `${t('addRecordingHelp')} ${t('sharedNote')}` : t('noRecordings')}</p>
          {state.recordings.map((r) => (
            <div className="row" key={r.memberId + r.dayKey}>
              <span>{memberOf(r.memberId)?.name} · {labelFor(r.dayKey)}</span>
              {shownKeys.has(`${r.memberId}/${r.dayKey}`)
                ? <span className="muted">✓ {t('alreadyBeside')}</span>
                : <button onClick={() => void api.setView(room.id, r.memberId, r.dayKey, 'add')}>{t('add')}</button>}
            </div>
          ))}
        </section>
      )}
      {panel === 'mine' && <MyPanel roomId={room.id} me={mine} t={t} lang={lang} duration={duration} today={state.today} linesSaved={words.saved}>
        <CompanyList company={mine.company} t={t} duration={duration} labelFor={labelFor} />
      </MyPanel>}
      {panel === 'screen' && <ScreenPanel watch={screenWatch} t={t} />}
      {panel === 'settings' && <SettingsPanel room={state.room} members={state.members} meId={mine.id} t={t} />}
      </aside>}
      {!full && <ShareLink t={t} />}
    </div>
  );
}

type T = ReturnType<typeof translator>['t'];

const CORNERS = ['br', 'bl', 'tr', 'tl'] as const;
type Corner = (typeof CORNERS)[number];

/** `floats`: small in a corner instead of between your friends. Drag it to pick the corner. */
function SelfTile({ drifted, driftedTo, stream, hint, name, onBreak, status, timer, floats, t }: { drifted: boolean; driftedTo: string[]; timer: React.ReactNode; stream: MediaStream | null; hint: string; name: string; onBreak: boolean; status: BreakStatus; floats: boolean; t: T }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
  const [corner, setCorner] = useState<Corner>(() => CORNERS.find((c) => c === localStorage.getItem('sbys-self-corner')) ?? 'br');
  const from = useRef<{ x: number; y: number } | null>(null);
  const moveTo = (c: string) => { localStorage.setItem('sbys-self-corner', c); setCorner(c as Corner); };
  const letGo = (e: React.PointerEvent<HTMLDivElement>) => { from.current = null; e.currentTarget.style.translate = ''; };
  const move = !floats ? {} : {
    tabIndex: 0, role: 'group', 'aria-label': `${name}. ${t('moveSelf')}`, title: t('moveSelf'),
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => { from.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (from.current) e.currentTarget.style.translate = `${e.clientX - from.current.x}px ${e.clientY - from.current.y}px`;
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!from.current) return;
      const me = e.currentTarget.getBoundingClientRect(), all = e.currentTarget.closest('.stage')!.getBoundingClientRect();
      const low = me.top + me.height / 2 > all.top + all.height / 2, right = me.left + me.width / 2 > all.left + all.width / 2;
      letGo(e);
      moveTo((low ? 'b' : 't') + (right ? 'r' : 'l'));
    },
    onPointerCancel: letGo,
    onKeyDown: (e: React.KeyboardEvent) => {
      const next = { ArrowUp: `t${corner[1]}`, ArrowDown: `b${corner[1]}`, ArrowLeft: `${corner[0]}l`, ArrowRight: `${corner[0]}r` }[e.key];
      if (next) { e.preventDefault(); moveTo(next); }
    },
  };
  return (
    <div className={`tile self ${floats ? `float ${corner}` : ''} ${drifted ? 'drifted' : ''}`} {...move}>
      <video ref={ref} autoPlay playsInline muted className="mirror" />
      <div className="tile-top">
        <span className="tile-name">{name}</span>
        {onBreak && <span className="tag">{BREAK_EMOJI[status]} {t('onBreak')}</span>}
        {drifted && <DriftTag to={driftedTo} t={t} />}
      </div>
      {hint && <div className="tile-center muted">{hint}</div>}
      {timer}
    </div>
  );
}

function MyPanel({ roomId, me, t, lang, duration, today, linesSaved, children }: { roomId: string; me: RoomState['me']; t: T; lang: Language; duration: (ms: number) => string; today: string; linesSaved: number; children: React.ReactNode }) {
  const [making, setMaking] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const day = me.sessionDay || today;

  const download = async () => {
    setErr('');
    setMaking(0);
    try {
      const blob = await makeTimelapse(roomId, day, (f) => setMaking(Math.round(f * 100)));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `study-${day}.mp4`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) { setErr(String((e as Error).message)); }
    setMaking(null);
  };

  return (
    <section className="panel">
      {me.recordedMs > 0 && <Thumbnail key={day} roomId={roomId} day={day} text={t('recordedLength', { time: duration(me.recordedMs) })} />}
      <h3>{t('myRecording')} · {new Date(`${day}T12:00:00`).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
      <p className="muted">{me.recordedMs > 0 ? t('myRecordingHelp') : t('nothingRecorded')}</p>
      <div className="row">
        <button disabled={making !== null || me.recordedMs < MIN_DAY_MS} onClick={download}>
          {making !== null ? t('making', { p: making }) : t('timelapse')}
        </button>
        <button className="danger" disabled={me.recordedMs === 0} onClick={async () => {
          if (confirm(t('confirmDelete'))) await api.deleteReel(roomId, me.id, day);
        }}>{t('deleteMyRecording')}</button>
      </div>
      {err && <p className="error">{err}</p>}
      <ShareRooms roomId={roomId} day={day} recordedMs={me.recordedMs} t={t} duration={duration} />
      {children}
      <Lines roomId={roomId} day={day} added={linesSaved} t={t} />
    </section>
  );
}

/** A still from your day, so you can see what was recorded. */
function Thumbnail({ roomId, day, text }: { roomId: string; day: string; text: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const gone = new AbortController();
    drawThumbnail(roomId, day, canvas.current!, gone.signal).then((ok) => { if (!gone.signal.aborted) setDrawn(ok); }).catch(() => { /* no picture; the panel still works */ });
    return () => gone.abort();
  }, [roomId, day]);
  return (
    <div className="thumbnail">
      <canvas ref={canvas} width={320} height={180} data-drawn={drawn} />
      <span className="tag">{text}</span>
    </div>
  );
}

function SettingsPanel({ room, members, meId, t }: { room: RoomInfo; members: MemberState[]; meId: string; t: T }) {
  const [demo, setDemo] = useState(false);
  return (
    <section className="panel">
      <h3>{t('creatorControls')}</h3>
      {members.filter((m) => m.id !== meId).map((m) => (
        <div className="row" key={m.id}>
          <span className="grow">{m.name}</span>
          <button onClick={() => void api.resetPin(room.id, m.id)}>{t('resetPin')}</button>
          <button className="danger" onClick={() => void api.remove(room.id, m.id)}>{t('removePerson')}</button>
        </div>
      ))}
      <label className="row"><input type="checkbox" checked={demo} onChange={(e) => { setDemo(e.target.checked); void api.setDemo(room.id, e.target.checked); }} /> {t('demoMode')}</label>
      {demo && <p className="muted">{location.origin}/demo/{room.id}</p>}
      <button className="danger" onClick={async () => {
        if (confirm(t('confirmDeleteRoom'))) { await api.deleteRoom(room.id); location.href = '/'; }
      }}>{t('deleteRoom')}</button>
    </section>
  );
}

function ShareLink({ t }: { t: T }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="share">
      <span className="muted">{t('shareLink')}</span> <code>{roomLink()}</code>{' '}
      <button onClick={async () => { await navigator.clipboard.writeText(roomLink()); setCopied(true); }}>{copied ? t('copied') : t('copy')}</button>
    </div>
  );
}

function Notice({ text, action }: { text: string; action?: () => void }) {
  return <div className="center"><p>{text}</p>{action && <button onClick={action}>OK</button>}</div>;
}
