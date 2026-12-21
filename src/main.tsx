import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Demo } from './pages/Demo';
import { Home } from './pages/Home';
import { RoomPage } from './pages/RoomPage';
import '@fontsource/patrick-hand';
import './styles.css';
import './themes.css';
import { savedTheme, setTheme } from './theme';

setTheme(savedTheme());

function App() {
  const path = location.pathname;
  const room = path.match(/^\/r\/([0-9a-f]{32})\/?$/);
  if (room) return <RoomPage roomId={room[1]} />;
  const demo = path.match(/^\/demo\/([0-9a-f]{32})\/?$/);
  if (demo) return <Demo roomId={demo[1]} />;
  return <Home />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
