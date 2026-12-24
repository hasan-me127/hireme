import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Character, type Mood } from './Character';
import { Landscape } from './Landscape';
import { linkedInAction, linkedInExtras, linkedInView, useLinkedIn } from './LinkedIn';
import { KeyForm } from './Setup';
import { Brand, useStore } from '../App';
import type { LinkedIn } from '../services/aiClient';
import './Questionnaire.css';

// The first run asks the user nothing. It reads their LinkedIn and builds the profile from that.

/** How far along each point of the LinkedIn read is, for the bar on top. */
const PROGRESS: Record<string, number> = {
  intro: 0.2,
  signin: 0.4,
  phone: 0.4,
  profile: 0.35,
  applied: 0.5,
  picks: 0.65,
  reading: 0.8,
  done: 0.9,
  failed: 0.2,
};

/** The first-run page frame: progress on top, the helper and what it says, one row of buttons below. */
function Frame(props: {
  progress: number;
  mood: Mood;
  say: ReactNode;
  children?: ReactNode;
  bar?: ReactNode;
  onBack?: () => void;
  onSubmit?: () => void;
}) {
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [props.progress]);
  const percent = Math.round(Math.min(1, Math.max(0.03, props.progress)) * 100);
  return (
    <form
      className="ob"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit?.();
      }}
    >
      <header className="ob-top">
        <Brand className="ob-brand" />
        <button
          type="button"
          className="ob-back"
          onClick={props.onBack}
          disabled={!props.onBack}
          aria-label="Back"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M12.5 4 6.5 10l6 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <div
          className="ob-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label="Progress"
        >
          <div style={{ width: `${percent}%` }} />
        </div>
      </header>

      <main ref={main} className="ob-main">
        <div className="ob-art" aria-hidden="true">
          <Landscape />
          <div className="ob-stage stage">
            <Character mood={props.mood} />
          </div>
          <span className="ob-art-caption">A little help for your next big step.</span>
        </div>
        <div className="ob-ask">
          <span className="ob-eyebrow">YOUR CAREER COMPANION</span>
          <h1 className="ob-say" aria-live="polite">
            {props.say}
          </h1>
          {props.children}
        </div>
      </main>

      {props.bar && <footer className="ob-bar">{props.bar}</footer>}
    </form>
  );
}

/** The helper reads LinkedIn on an Android phone. The profile page is needed, so it cannot be skipped. */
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
      onBack={
        stage.at === 'intro' || stage.at === 'failed'
          ? onBack
          : stage.at === 'copy' || stage.at === 'phone'
            ? flow.cancel
            : undefined
      }
      onSubmit={action?.run}
      bar={
        <>
          {linkedInExtras(flow, true).map((extra) => (
            <button key={extra.label} type="button" className="btn btn-quiet" onClick={extra.run}>
              {extra.label}
            </button>
          ))}
          {action && (
            <button type="submit" className="btn btn-primary">
              {action.label}
            </button>
          )}
        </>
      }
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
        say={
          failed
            ? "I couldn't reach the AI to build your profile."
            : 'Give me a moment. I am putting your profile together.'
        }
        onBack={
          failed
            ? () => {
                setRead(null);
                setFailed(false);
              }
            : undefined
        }
        onSubmit={failed && read ? () => void build(read) : undefined}
        bar={
          failed && (
            <button type="submit" className="btn btn-primary">
              Try again
            </button>
          )
        }
      >
        {failed && (
          <p className="sub">
            Check your connection{settings.ownKey ? ' and unlock your system keychain' : ''}, then try again.
            This import is available until you leave this screen.
          </p>
        )}
      </Frame>
    );
  }

  if (step === 'hello') {
    return (
      <Frame
        progress={0}
        mood="happy"
        say="Find your next role with HireMe."
        onSubmit={() => setStep(settings.aiReady ? 'linkedin' : 'key')}
        bar={
          <>
            {settings.ownKey && (
              <button type="button" className="btn btn-quiet" onClick={() => setStep('key')}>
                Change AI key
              </button>
            )}
            <button type="submit" className="btn btn-primary">
              Start
            </button>
          </>
        }
      >
        <p className="sub ob-lead">
          Get job matches in Bangladesh and abroad, draft cover letters, and build a 90-day plan from your
          LinkedIn profile.
        </p>
        <p>To start, you’ll need an Android phone signed into LinkedIn and a USB data cable.</p>
        <p className="meta">
          HireMe sends your imported LinkedIn information to the AI for analysis and saves your workspace on
          this computer.
        </p>
      </Frame>
    );
  }

  if (step === 'key') {
    return (
      <Frame
        progress={0.1}
        mood="idle"
        say="First I need an AI key to think with."
        onBack={() => setStep('hello')}
      >
        <KeyForm onConnected={() => setStep('linkedin')} />
      </Frame>
    );
  }

  return <LinkedInStep onBack={() => setStep('hello')} onDone={(linkedin) => void build(linkedin)} />;
}
