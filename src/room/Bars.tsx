// The room's buttons. TodayBar is the original row; FullBar serves the looks that fill the window.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BREAK_EMOJI, BREAK_STATUSES, type BreakStatus, type Language } from '../../shared/limits';
import { LANGUAGE_NAMES, type translator } from '../i18n';
import { savedTheme, setTheme, THEMES, type Theme } from '../theme';
import { LOOKS, useIdle, type Look } from './layout';
import { hasSideWindow } from './sideWindow';

export type Panel = 'none' | 'add' | 'mine' | 'settings';
type T = ReturnType<typeof translator>['t'];

export interface BarProps {
  t: T;
  studying: boolean; onBreak: boolean; hasCamera: boolean; blur: boolean; micOn: boolean; isOwner: boolean;
  breakStatus: BreakStatus;
  setBreakStatus: (s: BreakStatus) => void;
  setOnBreak: (on: boolean) => void;
  start: () => void; stop: () => void; toggleBlur: () => void; toggleMic: () => void;
  togglePanel: (p: Panel) => void;
}

export function TodayBar(p: BarProps) {
  const { t } = p;
  return (
    <footer className="controls">
      {!p.studying
        ? <button className="primary" onClick={p.start}>{t('startStudying')}</button>
        : <>
            {p.hasCamera && (!p.onBreak
              ? <button onClick={() => p.setOnBreak(true)}>{t('takeBreak')}</button>
              : <button className="primary" onClick={() => p.setOnBreak(false)}>{t('backToStudy')}</button>)}
            {p.hasCamera && (
              <select value={p.breakStatus} onChange={(e) => p.setBreakStatus(e.target.value as BreakStatus)} aria-label={t('breakStatus')}>
                {BREAK_STATUSES.map((s) => <option key={s} value={s}>{BREAK_EMOJI[s]} {t(s)}</option>)}
              </select>
            )}
            <button onClick={p.stop}>{t('stopStudying')}</button>
          </>}
      <button aria-pressed={p.blur} className={p.blur ? 'on' : ''} onClick={p.toggleBlur}>{p.blur ? t('blurOff') : t('blurOn')}</button>
      <button onClick={p.toggleMic} className={p.micOn ? 'on' : ''}>{p.micOn ? t('micOff') : t('micOn')}</button>
      <button onClick={() => p.togglePanel('add')}>{t('addRecording')}</button>
      <button onClick={() => p.togglePanel('mine')}>{t('myRecording')}</button>
      {p.isOwner && <button onClick={() => p.togglePanel('settings')}>{t('creatorControls')}</button>}
    </footer>
  );
}

interface FullBarProps extends BarProps {
  look: Look; lang: Language; changeLang: (l: Language) => void;
  recording: boolean;
  info: ReactNode; // bottom left
  self?: { inGrid: boolean; toggle: () => void };
}

export function FullBar(p: FullBarProps) {
  const { t } = p;
  const quiet = p.look === 'quiet';
  const [menus, setMenus] = useState(0); // open menus: never fade under someone's mouse
  // Fade only while the signs at the top say everything that matters: recording, and mic on.
  const idle = useIdle(quiet && p.recording && menus === 0);
  const [copied, setCopied] = useState(false);
  const onOpen = (open: boolean) => { setMenus((n) => n + (open ? 1 : -1)); setCopied(false); };

  const recordings = (
    <>
      <button onClick={() => p.togglePanel('add')}><Icon name="friends" />{t('addRecording')}</button>
      <button onClick={() => p.togglePanel('mine')}><Icon name="film" />{t('myRecording')}</button>
    </>
  );
  return (
    <footer className={`bar ${idle ? 'idle' : ''}`}>
      <div className="bar-info">{p.info}</div>
      <div className="bar-main">
        {!p.studying && <button className="primary start" onClick={p.start}>{t('startStudying')}</button>}
        <Round icon={p.micOn ? 'mic' : 'micOff'} label={p.micOn ? t('micOff') : t('micOn')} on={p.micOn} onClick={p.toggleMic} />
        {!quiet && <Round icon="blur" label={p.blur ? t('blurOff') : t('blurOn')} on={p.blur} onClick={p.toggleBlur} />}
        {p.studying && p.hasCamera && (p.onBreak
          ? <button className="primary start" onClick={() => p.setOnBreak(false)}>{t('backToStudy')}</button>
          : <Menu icon="cup" label={t('takeBreak')} onOpen={onOpen}>
              {BREAK_STATUSES.map((s) => <button key={s} onClick={() => { p.setBreakStatus(s); p.setOnBreak(true); }}><span className="emoji">{BREAK_EMOJI[s]}</span>{t(s)}</button>)}
            </Menu>)}
        <Menu icon="more" label={t('more')} onOpen={onOpen}>
          {quiet && <button onClick={p.toggleBlur}><Icon name="blur" />{p.blur ? t('blurOff') : t('blurOn')}</button>}
          <div className={quiet ? 'menu-group' : 'menu-group narrow-only'}>{recordings}</div>
          {p.self && <button onClick={p.self.toggle}><Icon name="self" />{p.self.inGrid ? t('selfFloat') : t('selfInGrid')}</button>}
          {p.isOwner && <button onClick={() => p.togglePanel('settings')}><Icon name="gear" />{t('creatorControls')}</button>}
          <button data-keep onClick={() => void navigator.clipboard.writeText(roomLink()).then(() => setCopied(true))}><Icon name="link" />{copied ? t('copied') : t('copyLink')}</button>
          <label>{t('theme')}<ThemeSelect t={t} /></label>
          <label>{t('language')}<LanguageSelect lang={p.lang} onChange={p.changeLang} t={t} /></label>
          {quiet && p.studying && <button className="danger" onClick={p.stop}><Icon name="stop" />{t('stopStudying')}</button>}
        </Menu>
        {!quiet && p.studying && <Round icon="stop" label={t('stopStudying')} className="stop" onClick={p.stop} />}
      </div>
      <div className="bar-side">
        {!quiet && <>
          <Round icon="friends" label={t('addRecording')} onClick={() => p.togglePanel('add')} />
          <Round icon="film" label={t('myRecording')} onClick={() => p.togglePanel('mine')} />
        </>}
      </div>
    </footer>
  );
}

/** The room's address, without anything added to it. */
export const roomLink = () => location.origin + location.pathname;

export function ThemeSelect({ t }: { t: T }) {
  const [theme, set] = useState(savedTheme);
  return (
    <select value={theme} aria-label={t('theme')} onChange={(e) => { const next = e.target.value as Theme; setTheme(next); set(next); }}>
      {Object.entries(THEMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
}

export function LanguageSelect({ lang, onChange, t }: { lang: Language; onChange: (l: Language) => void; t: T }) {
  return (
    <select value={lang} onChange={(e) => onChange(e.target.value as Language)} aria-label={t('language')}>
      {Object.entries(LANGUAGE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
}

/** Every layout, one click away. The little drawings show what each one does. */
export function LookPicker({ look, onChange, onSide, t }: { look: Look; onChange: (l: Look) => void; onSide: () => void; t: T }) {
  return (
    <div className="looks" role="group" aria-label={t('look')}>
      {(Object.keys(LOOKS) as Look[]).map((k) => (
        <button key={k} aria-pressed={k === look} title={t(LOOKS[k])} onClick={() => onChange(k)}><Icon name={k} /><span>{t(LOOKS[k])}</span></button>
      ))}
      {hasSideWindow() && <button title={t('lookSide')} onClick={onSide}><Icon name="side" /><span>{t('lookSide')}</span></button>}
    </div>
  );
}

/** The few buttons that fit in the side window. */
export function SideBar(p: BarProps & { timer: ReactNode; back: () => void }) {
  const { t } = p;
  return (
    <footer className="side-bar">
      {p.timer}
      <div className="bar-main">
        {!p.studying && <button className="primary start" onClick={p.start}>{t('startStudying')}</button>}
        <Round icon={p.micOn ? 'mic' : 'micOff'} label={p.micOn ? t('micOff') : t('micOn')} on={p.micOn} onClick={p.toggleMic} />
        {p.studying && p.hasCamera && <Round icon={p.onBreak ? 'play' : 'cup'} label={p.onBreak ? t('backToStudy') : t('takeBreak')} on={p.onBreak} onClick={() => p.setOnBreak(!p.onBreak)} />}
        {p.studying && <Round icon="stop" label={t('stopStudying')} className="stop" onClick={p.stop} />}
        <Round icon="back" label={t('sideBack')} onClick={p.back} />
      </div>
    </footer>
  );
}

function Round({ icon, label, on, className = '', onClick }: { icon: IconName; label: string; on?: boolean; className?: string; onClick: () => void }) {
  return <button className={`round ${className} ${on ? 'on' : ''}`} aria-label={label} title={label} onClick={onClick}><Icon name={icon} /></button>;
}

/** Opens upwards. Closes on a choice, a click elsewhere, or Escape. */
function Menu({ icon, label, onOpen, children }: { icon: IconName; label: string; onOpen: (open: boolean) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tell = useRef(onOpen);
  tell.current = onOpen;
  useEffect(() => {
    if (!open) return;
    tell.current(true);
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape); tell.current(false); };
  }, [open]);
  return (
    <div className="menu-root" ref={root}>
      <button className="round" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={icon} /></button>
      {open && <div className="menu" onClick={(e) => {
        const button = (e.target as Element).closest('button');
        if (button && !('keep' in button.dataset)) setOpen(false);
      }}>{children}</div>}
    </div>
  );
}

const ICONS = {
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  micOff: 'M9 9v2a3 3 0 0 0 4.500 2.600M15 11V6a3 3 0 0 0-5.800-1M6 11a6 6 0 0 0 9.500 4.900M18 11a6 6 0 0 1-.6 2.600M12 17v4M9 21h6M4 4l16 16',
  blur: 'M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11zM9 14a3 3 0 0 0 3 3',
  cup: 'M5 9h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5zM17 10h1.500a2.500 2.500 0 0 1 0 5H17M9 3v3M13 3v3',
  more: 'M12 5v.01M12 12v.01M12 19v.01',
  stop: 'M7 7h10v10H7z',
  friends: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.500a3.500 3.500 0 0 1 0 6M18 14.500a6.500 6.500 0 0 1 3.500 5.500',
  film: 'M4 5h16v14H4zM10 9l5 3-5 3z',
  self: 'M3 5h18v14H3zM13 12h5v4h-5z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M5.600 18.400l2.100-2.100M16.300 7.700l2.100-2.100',
  play: 'M8 5l11 7-11 7z',
  back: 'M3 5h18v14H3zM15 9l-6 6M9 10v5h5',
  today: 'M3 6h5v4H3zM10 6h5v4h-5zM17 6h4v4h-4zM3 19h18',
  meet: 'M3 4h8v6H3zM13 4h8v6h-8zM3 12h8v6H3zM13 12h8v6h-8zM8 21h8',
  quiet: 'M9 4h6M3 9h5v5H3zM10 9h5v5h-5zM17 9h4v5h-4zM10 19h4',
  move: 'M3 4h11v8H3zM12 14h9v6h-9zM5 15v4M3 17h4',
  table: 'M4 13a8 4 0 1 0 16 0 8 4 0 1 0-16 0zM4 4h4v3H4zM10 3h4v3h-4zM16 4h4v3h-4zM10 19h4v3h-4z',
  side: 'M3 4h18v16H3zM15 4v16M17 8h2M17 12h2M17 16h2',
  link: 'M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.700 5.700L12 17',
};
type IconName = keyof typeof ICONS;
const Icon = ({ name }: { name: IconName }) => <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;
