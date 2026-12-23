// What still has to leave this browser, in plain words, and a warning before you close the tab too early.
import { useEffect } from 'react';
import type { translator } from '../i18n';
import type { UploadState } from '../recorder/queue';

type T = ReturnType<typeof translator>['t'];

export interface Work {
  saving: boolean; // the last piece isn't in this browser's storage yet: closing now loses it
  upload: UploadState;
  words: number; // clips being turned into subtitles
}

/** Would keeping the tab open help? Not while uploads are stuck: those pieces are safe here and go later. */
export const isWorking = (w: Work) => w.saving || w.words > 0 || (w.upload.pending > 0 && !w.upload.stuck);

export function workText({ saving, upload, words }: Work, t: T): string | null {
  if (saving) return t('savingLast');
  if (upload.pending > 0) {
    if (upload.full) return t('storageFull');
    if (upload.offline) return t('offline');
    return upload.stuck ? t('sendLater', { n: upload.pending }) : t('uploading', { n: upload.pending });
  }
  return words > 0 ? t('writingLines') : null;
}

/** After you stop: what is still going out, then a clear "you can close this". */
export function SendingNote({ work, t }: { work: Work; t: T }) {
  const text = workText(work, t);
  const busy = isWorking(work);
  return (
    <div className={`sending ${text && !busy ? 'warning' : 'info'}`} role="status">
      {busy && <span className="spinner" aria-hidden="true" />}
      {text ?? `✓ ${t('allSent')}`}{busy && ` ${t('keepOpen')}`}
    </div>
  );
}

/** The browser shows its own "Leave site?" question; its words can't be changed. */
export function useLeaveWarning(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [on]);
}
