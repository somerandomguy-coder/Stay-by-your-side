// "On my screen": what can be looked at right now, what's in focus, and what distracts you.
import { useState } from 'react';
import type { translator } from '../i18n';
import { distracting, distracts, typedName, type Thing } from './rules';
import { canWatch, type ScreenWatch } from './useOnScreen';

type T = ReturnType<typeof translator>['t'];

export const nameOf = (name: string, t: T) => (name === 'browser:' ? t('browserPage') : name === 'file:' ? t('localFile') : name);

/** Always visible while you study, so you know it's looking and what it thinks. */
export function ScreenBadge({ watch, t, onClick }: { watch: ScreenWatch; t: T; onClick: () => void }) {
  if (!watch.on) return null;
  const { away } = watch;
  const text = !watch.connected ? t('screenNotConnected') : away.length ? t('inView', { name: away.map((n) => nameOf(n, t)).join(', ') }) : t('onTrack');
  return <button className={`badge screen-badge ${away.length ? 'away' : ''}`} onClick={onClick}>👀 {text}</button>;
}

/** On the tile of whoever drifted: theirs in every friend's room, and your own, so you know what they see. */
export function DriftTag({ to, t }: { to: string[]; t: T }) {
  const what = to.map((n) => nameOf(n, t)).join(', ');
  return <span className="tag drift-tag" title={what ? `${t('driftedOff')}: ${what}` : t('driftedOff')}>👀<span className={what ? '' : 'spare'}> {what || t('driftedOff')}</span></span>;
}

/** Once, for people who let friends see that they drifted back when it never said to what. */
export function NamesNote({ watch, t }: { watch: ScreenWatch; t: T }) {
  if (!watch.askAboutNames) return null;
  return (
    <div className="info drift" role="status">
      <span>{t('namesNew')}</span>
      <button onClick={() => watch.setFriendsSee(false)}>{t('namesNo')}</button>
      <button className="primary" onClick={() => watch.setFriendsSee(true)}>{t('namesYes')}</button>
    </div>
  );
}

/** @param seen friends are being told that you drifted  @param named and to what */
export function DriftReminder({ watch, seen, named, t }: { watch: ScreenWatch; seen: boolean; named: boolean; t: T }) {
  if (!watch.reminder?.length) return null;
  const names = watch.reminder;
  return (
    <div className="warning drift" role="alert">
      <span>{t('drifted', { name: names.map((n) => nameOf(n, t)).join(', ') })}{seen && ` ${t(named ? 'friendsSeeWhat' : 'friendsSeeIt')}`}</span>
      {names.length === 1 && <button onClick={() => { watch.setChoice(names[0], false); watch.dismiss(); }}>{t('itsForStudy')}</button>}
      <button className="primary" onClick={watch.dismiss}>{t('backToWork')}</button>
    </div>
  );
}

export function ScreenPanel({ watch, t }: { watch: ScreenWatch; t: T }) {
  return (
    <section className="panel screen-panel">
      <h3>{t('onMyScreen')}</h3>
      <p className="muted">{t('screenHelp')}</p>
      {!canWatch() ? <p className="warning">{t('screenNeedsChrome')}</p> : <>
        <label className="row"><input type="checkbox" checked={watch.on} onChange={(e) => watch.setOn(e.target.checked)} /> <b>{t('screenTurnOn')}</b></label>
        {watch.on && <label className="row"><input type="checkbox" checked={watch.friendsSee} onChange={(e) => watch.setFriendsSee(e.target.checked)} /> {t('friendsSeeDrift')}</label>}
        {watch.on && (watch.connected ? <NowOnScreen watch={watch} t={t} /> : <Install t={t} />)}
        <Distractions watch={watch} t={t} />
      </>}
      <p className="muted">🔒 {t('screenPrivacy')}</p>
    </section>
  );
}

function NowOnScreen({ watch, t }: { watch: ScreenWatch; t: T }) {
  const { screen } = watch;
  if (!screen) return <p className="muted">…</p>;
  return <>
    <ul className="on-screen" aria-label={t('onMyScreen')}>
      {screen.things.map((x) => <Row key={`${x.kind}${x.here}${x.name}`} thing={x} watch={watch} t={t} />)}
      {screen.focus === 'elsewhere' && !screen.apps && <li className="focused"><span className="grow">{t('anotherApp')}</span><span className="tag">{t('inFocus')}</span></li>}
    </ul>
    {screen.hiddenSound.length > 0 && <p className="muted">🎵 {t('hiddenSound', { name: screen.hiddenSound.map((n) => nameOf(n, t)).join(', ') })}</p>}
    {screen.apps ? <p className="muted">✓ {t('appsIncluded')}</p> : /Windows/.test(navigator.userAgent) && (
      <details>
        <summary>{t('appsToo')}</summary>
        <p className="muted">{t('appsWhy')}</p>
        <ol>
          <li><a href="/stay-helper-windows.zip" download>{t('appsDownload')}</a></li>
          <li>{t('appsInstall')}</li>
          <li>{t('appsAllow')}</li>
        </ol>
      </details>
    )}
  </>;
}

function Row({ thing, watch, t }: { thing: Thing; watch: ScreenWatch; t: T }) {
  const bad = !thing.here && distracts(thing, watch.choices);
  const name = thing.here ? t('thisRoom') : nameOf(thing.name, t);
  return (
    <li className={`${thing.focused ? 'focused' : ''} ${bad ? 'bad' : ''}`}>
      <span className="grow">{name}{thing.sound && ' 🔊'}</span>
      {thing.focused && <span className="tag">{t('inFocus')}</span>}
      {!thing.here && <button aria-pressed={bad} aria-label={`${t('distractsMe')}: ${name}`} className={bad ? 'on' : ''} onClick={() => watch.setChoice(thing.name, !bad)}>{t('distractsMe')}</button>}
    </li>
  );
}

function Distractions({ watch, t }: { watch: ScreenWatch; t: T }) {
  const [text, setText] = useState('');
  const list = distracting(watch.choices);
  return (
    <details>
      <summary>{t('distractionList', { n: list.length })}</summary>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const name = typedName(text); if (name) watch.setChoice(name, true); setText(''); }}>
        <input className="grow" value={text} maxLength={100} placeholder={t('siteOrApp')} aria-label={t('siteOrApp')} onChange={(e) => setText(e.target.value)} />
        <button>{t('add')}</button>
      </form>
      <div className="chips">
        {list.map((n) => <span className="chip" key={n}>{n}<button aria-label={`${t('remove')}: ${n}`} title={t('remove')} onClick={() => watch.setChoice(n, false)}>×</button></span>)}
      </div>
    </details>
  );
}

function Install({ t }: { t: T }) {
  const edge = /Edg\//.test(navigator.userAgent);
  return (
    <div className="info install">
      <b>{t('installTitle')}</b>
      <ol>
        <li><a href="/stay-extension.zip" download>{t('installDownload')}</a></li>
        <li>{t('installOpen')} <code>{edge ? 'edge' : 'chrome'}://extensions</code></li>
        <li>{t('installLoad')}</li>
        <li>{t('installConnect')}</li>
      </ol>
    </div>
  );
}
