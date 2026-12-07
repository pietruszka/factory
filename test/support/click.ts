import { fireEvent, screen } from '@testing-library/react';

export function click(id: string): void {
  fireEvent.click(screen.getByTestId(id));
}
