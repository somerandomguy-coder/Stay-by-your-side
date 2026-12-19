// The presence WebSocket: reconnects on its own and re-sends our state when it comes back.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, RoomState, ServerMessage } from '../../shared/protocol';

export type SocketStatus = 'connecting' | 'open' | 'closed' | 'full' | 'removed' | 'deleted';

export function useRoomSocket(roomId: string) {
  const [state, setState] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<SocketStatus>('connecting');
  const receivedAt = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const lastSent = useRef<ClientMessage | null>(null);

  useEffect(() => {
    let stopped = false;
    let retry: number | undefined;
    let ping: number | undefined;
    let final = false;

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${roomId}/ws`);
      wsRef.current = ws;
      setStatus('connecting');
      ws.onopen = () => {
        setStatus('open');
        if (lastSent.current) ws.send(JSON.stringify(lastSent.current));
        ping = window.setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'ping' })), 30_000);
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as ServerMessage;
        if (m.t === 'state') { receivedAt.current = Date.now(); setState(m); }
        if (m.t === 'full' || m.t === 'removed' || m.t === 'deleted') { final = true; setStatus(m.t); }
      };
      ws.onclose = (e) => {
        clearInterval(ping);
        if (stopped) return;
        if (final || [4001, 4003, 4004].includes(e.code)) {
          setStatus((s) => (s === 'open' || s === 'connecting' ? (e.code === 4001 ? 'full' : e.code === 4004 ? 'deleted' : 'removed') : s));
          return;
        }
        setStatus('closed');
        retry = window.setTimeout(connect, 2000);
      };
    };
    connect();
    const onOnline = () => { if (wsRef.current?.readyState === WebSocket.CLOSED) { clearTimeout(retry); connect(); } };
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(ping);
      window.removeEventListener('online', onOnline);
      wsRef.current?.close(1000);
    };
  }, [roomId]);

  const send = useCallback((m: ClientMessage) => {
    if (m.t === 'state') {
      if (JSON.stringify(m) === JSON.stringify(lastSent.current)) return;
      lastSent.current = m;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify(m));
  }, []);

  return { state, status, send, receivedAt };
}
