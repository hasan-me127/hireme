import { useCallback, useRef, useState } from 'react';
import type { Session } from './aiClient';

type Options = Parameters<Window['api']['setSettings']>[0];

/** Serialize local writes. Retry the latest edit, never an outdated snapshot. */
export function useLocalSave() {
  const pendingSession = useRef<Session | null>(null);
  const pendingOptions = useRef<Options>({});
  const writes = useRef(Promise.resolve());
  const [unsaved, setUnsaved] = useState(false);

  const flush = useCallback(() => {
    writes.current = writes.current.then(async () => {
      const snapshot = pendingSession.current;
      const options = pendingOptions.current;
      if (snapshot) {
        try {
          if (await window.api.saveSession(snapshot) && pendingSession.current === snapshot) {
            pendingSession.current = null;
          }
        } catch { /* Keep the unsaved snapshot for the retry button. */ }
      }
      if (Object.keys(options).length) {
        try {
          if (await window.api.setSettings(options) && pendingOptions.current === options) {
            pendingOptions.current = {};
          }
        } catch { /* Keep failed settings alongside any newer edits. */ }
      }
      setUnsaved(Boolean(pendingSession.current || Object.keys(pendingOptions.current).length));
    });
    return writes.current;
  }, []);

  const saveSession = useCallback((session: Session) => {
    pendingSession.current = session;
    void flush();
  }, [flush]);

  const saveOptions = useCallback((patch: Options) => {
    pendingOptions.current = { ...pendingOptions.current, ...patch };
    void flush();
  }, [flush]);

  const reset = useCallback(async () => {
    await writes.current;
    if (!await window.api.resetSession()) throw new Error('Could not clear session');
    pendingSession.current = null;
    setUnsaved(Boolean(Object.keys(pendingOptions.current).length));
  }, []);

  return { unsaved, saveSession, saveOptions, retry: flush, reset };
}
