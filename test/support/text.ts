import { screen } from '@testing-library/react';

export function text(id: string): string {
  return screen.getByTestId(id).textContent ?? '';
}
