// Who studied with your recordings. A recording can't notice who is watching, so the room tells you.
import { useState } from 'react';
import type { CompanyInfo } from '../../shared/protocol';
import type { translator } from '../i18n';

interface Props {
  company: CompanyInfo[];
  t: ReturnType<typeof translator>['t'];
  duration: (ms: number) => string;
  labelFor: (dayKey: string) => string;
}

function text(c: CompanyInfo, p: Props) {
  const vars = { name: c.name, label: p.labelFor(c.dayKey), time: p.duration(c.watchedMs) };
  return p.t(c.stayedToEnd ? 'stayedToEnd' : 'studiedWithYou', vars);
}

const keyOf = (c: CompanyInfo) => `${c.viewerId}/${c.viewerDay}/${c.dayKey}`;

/** News since you last dismissed it. A friend who has since reached the end is news again. */
export function CompanyNote(p: Props & { roomId: string }) {
  const store = `sbys-company-${p.roomId}`;
  const [seen, setSeen] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(store) ?? '{}'); } catch { return {}; }
  });
  const news = p.company.filter((c) => !(keyOf(c) in seen) || (c.stayedToEnd && !seen[keyOf(c)]));
  if (!news.length) return null;
  const dismiss = () => {
    // Keep only what the server still lists, so this never grows.
    const next = Object.fromEntries(p.company.map((c) => [keyOf(c), c.stayedToEnd]));
    localStorage.setItem(store, JSON.stringify(next));
    setSeen(next);
  };
  return (
    <div className="company">
      <ul>{news.slice(0, 5).map((c) => <li key={keyOf(c)}>{c.stayedToEnd ? '🌟' : '💛'} {text(c, p)}</li>)}</ul>
      <button onClick={dismiss}>{p.t('nice')}</button>
    </div>
  );
}

export function CompanyList(p: Props) {
  return (
    <>
      <h4>{p.t('whoStayed')}</h4>
      {p.company.length === 0 && <p className="muted">{p.t('nobodyYet')}</p>}
      {p.company.map((c) => <div className="row" key={keyOf(c)}>{c.stayedToEnd ? '🌟' : '💛'} {text(c, p)}</div>)}
    </>
  );
}
