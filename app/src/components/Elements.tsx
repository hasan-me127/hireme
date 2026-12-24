import type { ReactNode } from 'react';
import { useStore } from '../App';

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p className="sub">{children}</p>
    </div>
  );
}

export function Check({ id, children }: { id: string; children: ReactNode }) {
  const { session, toggleDone } = useStore();
  return (
    <li>
      <label className="check">
        <input
          type="checkbox"
          data-task-id={id}
          checked={session.done.includes(id)}
          onChange={() => toggleDone(id)}
        />
        <span>{children}</span>
      </label>
    </li>
  );
}
