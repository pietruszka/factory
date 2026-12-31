import { useId, useRef, type ReactNode } from 'react';

import { sheet, sheetButton, sheetHead, sheetSub, sheetTitle } from './sheet.css';

/** A button that opens a panel on the right. The browser keeps the focus inside, closes on Escape and gives the focus back to the button. */
export function Sheet({ title, sub, testId, children }: { title: string; sub?: ReactNode; testId: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" className={sheetButton} aria-haspopup="dialog" data-testid={testId} onClick={() => dialog.current?.showModal()}>{title}</button>
      <dialog ref={dialog} className={sheet} aria-labelledby={titleId} data-testid={`${testId}.sheet`}>
        <div className={sheetHead}>
          <div>
            <h2 id={titleId} className={sheetTitle}>{title}</h2>
            {sub === undefined ? null : <p className={sheetSub}>{sub}</p>}
          </div>
          <button type="button" className={sheetButton} data-testid={`${testId}.close`} onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {children}
      </dialog>
    </>
  );
}
