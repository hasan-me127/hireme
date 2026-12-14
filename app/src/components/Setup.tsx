import { useEffect, useState } from 'react';
import { SEARCH_EVERY_HOURS, useStore } from '../App';
import { speak } from '../services/sound';
import './Setup.css';

const KEY_SITE = 'https://open.bigmodel.cn';

/** The field that takes a Zhipu AI (GLM) key and checks it. */
export function KeyForm({ onConnected }: { onConnected(): void }) {
  const { connect } = useStore();
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (checking) return;
    setChecking(true);
    setError('');
    const problem = await connect(key);
    setChecking(false);
    if (problem) setError(problem);
    else onConnected();
  };

  return (
    <div className="keyform">
      <div className="keyform-row">
        <input
          className="input"
          type="password"
          autoFocus
          placeholder="Paste your Zhipu AI (GLM) key"
          aria-label="Zhipu AI key"
          value={key}
          onChange={(e) => { setKey(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }}
        />
        <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={checking || !key.trim()}>
          {checking ? 'Checking…' : 'Connect'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <p className="meta">
        The key is saved on this computer only.{' '}
        <button type="button" className="link" onClick={() => void window.api.openUrl(KEY_SITE)}>Get a free key at open.bigmodel.cn</button>
      </p>
    </div>
  );
}

export function Settings() {
  const { settings, setAutoSearch, setOption, startOver } = useStore();
  const [changingKey, setChangingKey] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [linkedIn, setLinkedIn] = useState(false);
  useEffect(() => { void window.api.linkedinSignedIn().then(setLinkedIn); }, []);
  const signOut = async () => { await window.api.linkedinSignOut(); setLinkedIn(false); };

  return (
    <div className="view">
      <h1>Settings</h1>

      <ul className="settings">
        <li>
          <div>
            <h2>AI</h2>
            <p className="sub">{settings.ownKey ? 'Using your own Zhipu key. It stays on this computer.' : 'The AI is included. Nothing to set up.'}</p>
          </div>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setChangingKey(!changingKey)}>
            {changingKey ? 'Close' : settings.ownKey ? 'Change key' : 'Use my own key'}
          </button>
          {changingKey && <div className="settings-wide"><KeyForm onConnected={() => setChangingKey(false)} /></div>}
        </li>

        <li>
          <div>
            <h2><label htmlFor="auto">Search on my own</label></h2>
            <p className="sub">Every {SEARCH_EVERY_HOURS} hours while the app is open.</p>
          </div>
          <input id="auto" type="checkbox" className="switch" checked={settings.autoSearch} onChange={(e) => setAutoSearch(e.target.checked)} />
        </li>

        <li>
          <div>
            <h2><label htmlFor="remind">Daily reminder</label></h2>
            <p className="sub">Once a day I show your task for the day: the next part of your LinkedIn profile, then your plan.</p>
          </div>
          <input id="remind" type="checkbox" className="switch" checked={settings.remind} onChange={(e) => setOption('remind', e.target.checked)} />
        </li>

        <li>
          <div>
            <h2><label htmlFor="autostart">Open with the computer</label></h2>
            <p className="sub">HireMe opens when you turn the computer on, so the reminder comes every day.</p>
          </div>
          <input id="autostart" type="checkbox" className="switch" checked={settings.autoStart} onChange={(e) => setOption('autoStart', e.target.checked)} />
        </li>

        <li>
          <div>
            <h2><label htmlFor="sounds">Sounds</label></h2>
            <p className="sub">I say a few short things out loud: when I find jobs, when a search takes long, and what I think of your LinkedIn profile.</p>
          </div>
          <div className="actions">
            {settings.sounds && <button type="button" className="btn btn-quiet btn-sm" onClick={() => speak('found')}>Hear it</button>}
            <input id="sounds" type="checkbox" className="switch" checked={settings.sounds} onChange={(e) => setOption('sounds', e.target.checked)} />
          </div>
        </li>

        {linkedIn && (
          <li>
            <div>
              <h2>LinkedIn</h2>
              <p className="sub">You signed in to LinkedIn inside this app with an older version. It is no longer needed.</p>
            </div>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void signOut()}>Sign out</button>
          </li>
        )}

        <li>
          <div>
            <h2>Cover letters</h2>
            <p className="sub">Every letter is also saved as a text file.</p>
          </div>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void window.api.openLetters()}>Open folder</button>
        </li>

        <li>
          <div>
            <h2>Start over</h2>
            <p className="sub">Clears your profile, jobs, letter list and plan. Letter files stay.</p>
          </div>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirming(true)} disabled={confirming}>Start over</button>
          {confirming && (
            <div className="settings-wide confirm" role="alertdialog" aria-label="Start over">
              <p>Clear everything and read your LinkedIn again?</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void startOver()}>Yes, clear it</button>
              <button type="button" className="confirm-close" onClick={() => setConfirming(false)} aria-label="Close">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              </button>
            </div>
          )}
        </li>
      </ul>
    </div>
  );
}
