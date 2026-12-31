import { useState, type ReactNode } from 'react';
import { LuMoon, LuSun } from 'react-icons/lu';
import { Link } from 'react-router';

import headUrl from './assets/idle-head.svg';
import { brandBlock, logo, main, nav, navLink, page, product, themeButton, top, wordmark } from './app.css';
import { darkTheme, lightTheme } from './theme.css';

export function AppWrapper({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(darkTheme);
  const light = theme === lightTheme;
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
        <button type="button" className={themeButton} aria-label="Theme" data-testid="app.theme" onClick={() => setTheme(light ? darkTheme : lightTheme)}>
          {light ? <LuSun size={12} aria-hidden /> : <LuMoon size={12} aria-hidden />}
        </button>
      </header>
      <div className={main}>{children}</div>
    </div>
  );
}
