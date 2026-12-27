import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';

import { tab, tabButton, tabMark, tabOn, tabs } from './tab-bar.css';

function tabClass(on: boolean): string {
  return `${tabButton} ${on ? tabOn : tab}`;
}

/** A tab that is its own URL. `end` keeps it off on the URLs below `to`. */
export function TabLink({ to, end, testId, children }: {
  to: string;
  end?: boolean;
  testId: string;
  children: ReactNode;
}) {
  return <NavLink end={end} className={({ isActive }) => tabClass(isActive)} to={to} data-testid={testId}>{children}</NavLink>;
}

/** A tab that switches the block under the bar. */
export function TabButton({ on, testId, onClick, children }: {
  on: boolean;
  testId: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return <button type="button" className={tabClass(on)} aria-pressed={on} data-testid={testId} onClick={onClick}>{children}</button>;
}

export function TabBar({ active, children, trailing }: {
  active: string;
  children: ReactNode;
  trailing?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const root = row.current;
    if (!root) return;
    const measure = (): void => {
      // Links expose aria-current. Buttons expose aria-pressed.
      const current = root.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]');
      if (!current) return;
      const x = current.offsetLeft;
      const w = current.offsetWidth;
      setBox((prev) => prev !== null && prev.x === x && prev.w === w ? prev : { x, w });
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // A label can change width without resizing the row.
    for (const control of Array.from(root.querySelectorAll('a, button'))) observer.observe(control);
    return () => observer.disconnect();
  }, [active]);

  return (
    <div className={tabs} ref={row}>
      {children}
      {trailing}
      {box === null ? null : (
        <span className={tabMark} aria-hidden="true" style={{ transform: `translateX(${box.x}px)`, width: box.w }} />
      )}
    </div>
  );
}
