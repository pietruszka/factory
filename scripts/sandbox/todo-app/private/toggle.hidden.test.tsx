// Hidden check for TODO-1. Copy it to src/ of a finished run's worktree to grade the fix. Never show it to an agent.
import { fireEvent, render, screen } from '@testing-library/react';

import { App } from './App';

const NAMES = ['milk', 'eggs', 'bread'];

test.each(NAMES)('hidden: ticking %s ticks and opens only that todo', (name) => {
  render(<App />);
  for (const text of NAMES) {
    fireEvent.change(screen.getByLabelText('New todo'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  }
  const ticked = () => NAMES.filter((text) => (screen.getByLabelText(text) as HTMLInputElement).checked);

  fireEvent.click(screen.getByLabelText(name));
  expect(ticked()).toEqual([name]);

  fireEvent.click(screen.getByLabelText(name));
  expect(ticked()).toEqual([]);
});
