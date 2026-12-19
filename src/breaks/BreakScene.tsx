// What live friends see while someone is on a break. Scenes are picked from a registry,
// so music and effects can be added later without touching room logic.
import { useEffect, useState, type ComponentType } from 'react';
import { BREAK_EMOJI, type BreakStatus } from '../../shared/limits';

export interface BreakSceneProps { name: string; status: BreakStatus | null; startedAt: number; label: string; serverOffset: number }

function elapsed(startedAt: number, offset: number) {
  const s = Math.max(0, Math.floor((Date.now() + offset - startedAt) / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function useTicker() {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), 1000); return () => clearInterval(t); }, []);
}

/** The plain card: name, a timer and the status. */
export function SimpleCard({ name, status, startedAt, label, serverOffset }: BreakSceneProps) {
  useTicker();
  return (
    <div className="break-card">
      <div className="break-emoji">{status ? BREAK_EMOJI[status] : '⏸'}</div>
      <div className="break-name">{name}</div>
      <div className="break-label">{label}</div>
      <div className="break-timer">{elapsed(startedAt, serverOffset)}</div>
    </div>
  );
}

export const BREAK_SCENES: Record<string, ComponentType<BreakSceneProps>> = {
  simple: SimpleCard,
};

export function BreakScene(props: BreakSceneProps & { scene?: string }) {
  const Scene = BREAK_SCENES[props.scene ?? 'simple'] ?? SimpleCard;
  return <Scene {...props} />;
}
