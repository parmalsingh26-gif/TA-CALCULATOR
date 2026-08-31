import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export function ThemeToggle() {
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('ta-dark-mode');
    if (saved !== null) return saved === 'true';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('ta-dark-mode', String(dark));
  }, [dark]);

  return (
    <button
      onClick={() => setDark(v => !v)}
      title={dark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      className={`
        relative inline-flex items-center justify-center w-9 h-9 rounded-lg
        transition-all duration-200
        
      `}
    >
      {dark
        ? <Sun size={18} className="animate-pulse-once" />
        : <Moon size={18} />
      }
    </button>
  );
}
