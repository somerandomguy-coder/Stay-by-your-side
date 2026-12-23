// Your subtitles: correct or delete a line, and keep a list of words the app should know.
import { Fragment, useEffect, useState } from 'react';
import { LINE_MAX_CHARS, MAX_WORDS_CHARS } from '../../shared/limits';
import { api } from '../api';
import type { translator } from '../i18n';

type T = ReturnType<typeof translator>['t'];
interface Line { id: number; atMs: number; text: string }

const STORE = 'sbys-words';
/** Kept in this browser, so the same list works in every room. It is sent along with what you say. */
export const myWords = () => localStorage.getItem(STORE) ?? '';

/** `added` grows whenever a new line was saved. */
export function Lines({ roomId, day, added, t }: { roomId: string; day: string; added: number; t: T }) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => { api.myLines(roomId, day).then((r) => setLines(r.lines)).catch(() => {}); }, [roomId, day, added]);
  return (
    <div className="lines">
      <h4>{t('myLines')}</h4>
      <WordList t={t} />
      {lines.map((l) => (
        <LineRow key={l.id} line={l} t={t}
          save={async (text) => { const r = await api.editLine(roomId, l.id, text); setLines((x) => x.map((y) => (y.id === l.id ? { ...y, text: r.text } : y))); }}
          remove={async () => { await api.deleteLine(roomId, l.id); setLines((x) => x.filter((y) => y.id !== l.id)); }} />
      ))}
    </div>
  );
}

function LineRow({ line, save, remove, t }: { line: Line; save: (text: string) => Promise<void>; remove: () => Promise<void>; t: T }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try { await f(); } catch { setError(true); }
    setBusy(false);
  };
  const time = `${Math.floor(line.atMs / 60000)}:${String(Math.floor((line.atMs % 60000) / 1000)).padStart(2, '0')}`;
  return (
    <form className="row line" onSubmit={(e) => { e.preventDefault(); if (draft?.trim()) void act(async () => { await save(draft); setDraft(null); }); }}>
      <span className="muted">{time}</span>
      {/* The keys matter: without them the Edit button becomes the Save button mid-click, and saves at once. */}
      {draft === null
        ? <Fragment key="read"><span className="grow">{line.text}</span>
            <button type="button" onClick={() => setDraft(line.text)}>{t('edit')}</button>
            <button type="button" disabled={busy} onClick={() => void act(remove)}>{t('delete')}</button></Fragment>
        : <Fragment key="edit"><input className="grow" autoFocus aria-label={t('edit')} maxLength={LINE_MAX_CHARS} value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null); }} />
            <button className="primary" disabled={busy || !draft.trim()}>{t('save')}</button>
            <button type="button" onClick={() => setDraft(null)}>{t('cancel')}</button></Fragment>}
      {error && <span className="error">{t('errGeneric')}</span>}
    </form>
  );
}

function WordList({ t }: { t: T }) {
  const [words, setWords] = useState(myWords);
  return (
    <details className="words">
      <summary>{t('wordsTitle')}</summary>
      <p className="muted" id="words-help">{t('wordsHelp')}</p>
      <textarea rows={5} maxLength={MAX_WORDS_CHARS} value={words} aria-label={t('wordsTitle')} aria-describedby="words-help"
        placeholder={'Tailscale\neigenvalue\ntên lét = Tailscale'}
        onChange={(e) => { setWords(e.target.value); localStorage.setItem(STORE, e.target.value); }} />
    </details>
  );
}
