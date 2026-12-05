import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { eyebrow, nav, navLink, page, themeButton, top } from './app.css';
import { darkTheme, lightTheme } from './theme.css';

export function AppWrapper({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(darkTheme);
  return (
    <div className={`${theme} ${page}`}>
      <header className={top}>
        <div>
          <p className={eyebrow}>Inspector · read-only</p>
          <nav className={nav} aria-label="Inspector">
            <Link className={navLink} to="/runs">Runs</Link>
          </nav>
        </div>
        <button type="button" className={themeButton} onClick={() => setTheme(theme === darkTheme ? lightTheme : darkTheme)}>Theme</button>
      </header>
      {children}
    </div>
  );
}
