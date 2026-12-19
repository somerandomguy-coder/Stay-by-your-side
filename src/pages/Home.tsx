import { useState } from 'react';
import { LANGUAGES, type Language } from '../../shared/limits';
import { api } from '../api';
import { browserLanguage, LANGUAGE_NAMES, translator } from '../i18n';

export function Home() {
  const [lang, setLang] = useState<Language>(browserLanguage());
  const { t } = translator(lang);
  const [form, setForm] = useState({ name: '', creatorName: '', pin: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { roomId } = await api.createRoom({ ...form, password: form.password || undefined, timezone, language: lang });
      localStorage.setItem('sbys-lang', lang);
      location.href = `/r/${roomId}`;
    } catch {
      setError(t('errGeneric'));
      setBusy(false);
    }
  };

  return (
    <div className="home">
      <h1>{t('appName')}</h1>
      <p className="tagline">{t('tagline')}</p>
      <form className="card" onSubmit={submit}>
        <h2>{t('createRoom')}</h2>
        <label>{t('roomName')}<input required maxLength={30} value={form.name} onChange={set('name')} /></label>
        <label>{t('yourName')}<input required maxLength={30} value={form.creatorName} onChange={set('creatorName')} /></label>
        <label>{t('pin')}<input required inputMode="numeric" pattern="\d{4,8}" value={form.pin} onChange={set('pin')} />
          <small className="muted">{t('pinHint')}</small></label>
        <label>{t('password')}<input type="password" value={form.password} onChange={set('password')} /></label>
        <label>{t('language')}
          <select value={lang} onChange={(e) => setLang(e.target.value as Language)}>
            {LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
          </select>
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>{t('create')}</button>
      </form>
    </div>
  );
}
