// Who you see by default, plus your own additions and removals.
import { FIRST_ARRIVAL_TILES, MIN_DAY_MS } from './limits';

export interface DayInfo { memberId: string; dayKey: string; recordedMs: number; startedAt: number }
export interface OnlineInfo { memberId: string; live: boolean; onBreak: boolean }
export interface ViewInfo { memberId: string; dayKey: string; added: boolean; hidden: boolean }

export type Tile =
  | { kind: 'live'; memberId: string }
  | { kind: 'break'; memberId: string }
  | { kind: 'reel'; memberId: string; dayKey: string };

export function defaultTiles(viewerId: string, today: string, days: DayInfo[], online: OnlineInfo[]): Tile[] {
  const onlineBy = new Map(online.filter((o) => o.memberId !== viewerId).map((o) => [o.memberId, o]));
  const todayDays = days.filter((d) => d.dayKey === today && d.memberId !== viewerId && d.recordedMs > 0);
  const startOf = (id: string) => days.find((d) => d.memberId === id && d.dayKey === today)?.startedAt;

  const studiedToday = new Map<string, number>(); // member -> when they started today
  for (const d of todayDays) studiedToday.set(d.memberId, d.startedAt);
  for (const o of onlineBy.values()) if ((o.live || o.onBreak) && !studiedToday.has(o.memberId)) studiedToday.set(o.memberId, Infinity);

  // Others who studied today: live if online, recorded if not.
  const todayTiles = [...studiedToday.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([memberId]): Tile => {
      const o = onlineBy.get(memberId);
      if (o?.live) return { kind: 'live', memberId };
      if (o?.onBreak) return { kind: 'break', memberId };
      return { kind: 'reel', memberId, dayKey: today };
    });

  // You're first if nobody started before you. (No start today means a session carried over from
  // before 4am, so they were here first.) Until you start, anyone who has is ahead of you.
  const myStart = startOf(viewerId) ?? Infinity;
  const first = [...studiedToday.keys()].every((id) => (startOf(id) ?? -Infinity) > myStart);

  if (first) {
    // Everyone's last study day, most recent first. These stay when friends arrive later; a friend
    // who studies today only replaces their own recording.
    const latest = new Map<string, DayInfo>();
    for (const d of days) {
      if (d.memberId === viewerId || d.dayKey >= today || d.recordedMs < MIN_DAY_MS) continue;
      const cur = latest.get(d.memberId);
      if (!cur || d.dayKey > cur.dayKey) latest.set(d.memberId, d);
    }
    return [...latest.values()]
      .sort((a, b) => (a.dayKey === b.dayKey ? b.startedAt - a.startedAt : a.dayKey < b.dayKey ? 1 : -1))
      .slice(0, FIRST_ARRIVAL_TILES)
      .filter((d) => !studiedToday.has(d.memberId))
      .map((d): Tile => ({ kind: 'reel', memberId: d.memberId, dayKey: d.dayKey }))
      .concat(todayTiles);
  }

  return todayTiles;
}

/** Apply the viewer's own additions and removals (they affect only their view). */
export function applyViews(tiles: Tile[], views: ViewInfo[], today: string): Tile[] {
  const key = (m: string, d: string) => `${m}/${d}`;
  const hidden = new Set(views.filter((v) => v.hidden).map((v) => key(v.memberId, v.dayKey)));
  const out = tiles.filter((t) => t.kind !== 'reel' || !hidden.has(key(t.memberId, t.dayKey)));
  for (const v of views) {
    if (!v.added || v.hidden) continue;
    if (out.some((t) => t.kind === 'reel' && t.memberId === v.memberId && t.dayKey === v.dayKey)) continue;
    // A friend who is live today replaces their own recording of today.
    if (v.dayKey === today && out.some((t) => t.kind !== 'reel' && t.memberId === v.memberId)) continue;
    out.push({ kind: 'reel', memberId: v.memberId, dayKey: v.dayKey });
  }
  return out;
}
