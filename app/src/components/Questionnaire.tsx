import { useState, type ReactNode } from 'react';
import { Character, type Mood } from './Character';
import { linkedInAction, linkedInExtras, linkedInView, useLinkedIn } from './LinkedIn';
import { KeyForm } from './Setup';
import { Brand, useStore } from '../App';
import type { LinkedIn } from '../services/aiClient';
import './Questionnaire.css';

// The first run asks the user nothing. It reads their LinkedIn and builds the profile from that.

/** How far along each point of the LinkedIn read is, for the bar on top. */
const PROGRESS: Record<string, number> = { intro: 0.2, signin: 0.4, phone: 0.4, profile: 0.35, applied: 0.5, picks: 0.65, reading: 0.8, done: 0.9, failed: 0.2 };

/** The first-run page frame: progress on top, the helper and what it says, one row of buttons below. */
function Frame(props: { progress: number; mood: Mood; say: ReactNode; children?: ReactNode; bar?: ReactNode; onBack?: () => void; onSubmit?: () => void }) {
  const percent = Math.round(Math.min(1, Math.max(0.03, props.progress)) * 100);
  return (
    <form className="ob" onSubmit={(e) => { e.preventDefault(); props.onSubmit?.(); }}>
      <header className="ob-top">
        <Brand className="ob-brand" />
        <button type="button" className="ob-back" onClick={props.onBack} disabled={!props.onBack} aria-label="Back">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <div className="ob-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Progress">
          <div style={{ width: `${percent}%` }} />
        </div>
      </header>

      <main className="ob-main">
        <div className="ob-stage stage"><Character mood={props.mood} /></div>
        <div className="ob-ask">
          <h1 className="ob-say">{props.say}</h1>
          {props.children}
        </div>
      </main>

      {props.bar && <footer className="ob-bar">{props.bar}</footer>}
    </form>
  );
}

/** The helper reads LinkedIn, from the user's own browser or a sign-in here. The profile page is needed, so it cannot be skipped. */
function LinkedInStep({ onBack, onDone }: { onBack(): void; onDone(linkedin: LinkedIn): void }) {
  const flow = useLinkedIn(true);
  const view = linkedInView(flow, true);
  const action = linkedInAction(flow, onDone);
  const { stage } = flow;
  return (
    <Frame
      progress={PROGRESS[stage.at === 'copy' ? stage.page : stage.at]}
      mood={view.mood}
      say={view.title}
      onBack={stage.at === 'intro' || stage.at === 'failed' ? onBack : stage.at === 'copy' || stage.at === 'phone' ? flow.cancel : undefined}
      onSubmit={action?.run}
      bar={stage.at !== 'reading' && (
        <>
          {linkedInExtras(flow, true).map((extra) => <button key={extra.label} type="button" className="btn btn-quiet" onClick={extra.run}>{extra.label}</button>)}
          {action && <button type="submit" className="btn btn-primary">{action.label}</button>}
        </>
      )}
    >
      {view.body}
    </Frame>
  );
}

export function Onboarding() {
  const { settings, busy, finishOnboarding } = useStore();
  const [step, setStep] = useState<'hello' | 'key' | 'linkedin'>('hello');
  const [read, setRead] = useState<LinkedIn | null>(null);
  const [failed, setFailed] = useState(false);

  const build = async (linkedin: LinkedIn) => {
    setRead(linkedin);
    setFailed(false);
    if (!(await finishOnboarding(linkedin))) setFailed(true);
  };

  if (busy === 'profile' || (failed && read)) {
    return (
      <Frame
        progress={1}
        mood={failed ? 'tired' : 'thinking'}
        say={failed ? "I couldn't reach the AI to build your profile." : 'Give me a moment. I am putting your profile together.'}
        onBack={failed ? () => setFailed(false) : undefined}
        onSubmit={failed && read ? () => void build(read) : undefined}
        bar={failed && <button type="submit" className="btn btn-primary">Try again</button>}
      >
        {failed && <p className="sub">Check your internet, then try again. What I read from your LinkedIn is kept.</p>}
      </Frame>
    );
  }

  if (step === 'hello') {
    return (
      <Frame
        progress={0}
        mood="happy"
        say="Hi, I'm Landit. I help you land a job."
        onSubmit={() => setStep(settings.aiReady ? 'linkedin' : 'key')}
        bar={<button type="submit" className="btn btn-primary">Start</button>}
      >
        <p className="sub ob-lead">
          I ask you no questions. I read your LinkedIn and work out from it the job you want. Then I find jobs that fit you, in Bangladesh and around the world, write your cover letters and plan your next 90 days. I stay until you are hired.
        </p>
        <p className="meta">What I read goes to the AI to write your results. It is saved on this computer only.</p>
      </Frame>
    );
  }

  if (step === 'key') {
    return (
      <Frame progress={0.1} mood="idle" say="First I need an AI key to think with." onBack={() => setStep('hello')}>
        <KeyForm onConnected={() => setStep('linkedin')} />
      </Frame>
    );
  }

  return <LinkedInStep onBack={() => setStep('hello')} onDone={(linkedin) => void build(linkedin)} />;
}
