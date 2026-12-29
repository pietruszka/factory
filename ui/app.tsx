import { useState, type ReactNode } from 'react';
import { LuMoon, LuSun } from 'react-icons/lu';
import { Link } from 'react-router';

import headUrl from './assets/idle-head.svg';
import { barTools, brandBlock, logo, main, nav, navLink, page, product, readOnly, themeButton, top, wordmark } from './app.css';
import { useServer } from './hooks/use-server';
import { darkTheme, lightTheme } from './theme.css';

export function AppWrapper({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(darkTheme);
  const serverInfo = useServer();
  const light = theme === lightTheme;
  const bound = serverInfo.data?.server;
  const host = bound === undefined ? null : `${bound.host}:${bound.port}`;
  return (
    <div className={`${theme} ${page}`}>
      <header className={top}>
        <div className={brandBlock}>
          <img className={logo} src={headUrl} alt="" />
          <p className={wordmark}>factory</p>
          <p className={product}>inspect</p>
          <nav className={nav} aria-label="Inspector">
            <Link className={navLink} to="/runs" data-testid="app.nav.runs">Runs</Link>
          </nav>
        </div>
        <div className={barTools}>
          <p className={readOnly} data-testid="app.chip.server">{host === null ? 'read-only' : `read-only · ${host}`}</p>
          <button type="button" className={themeButton} aria-label="Theme" data-testid="app.theme" onClick={() => setTheme(light ? darkTheme : lightTheme)}>
            {light ? <LuSun size={12} aria-hidden /> : <LuMoon size={12} aria-hidden />}
          </button>
        </div>
      </header>
      <div className={main}>{children}</div>
    </div>
  );
}
