import { screen } from '@testing-library/react';

export function text(id: string): string {
  return screen.getByTestId(id).textContent ?? '';
}

export async function see(id: string): Promise<string> {
  await screen.findByTestId(id);
  return text(id);
}
