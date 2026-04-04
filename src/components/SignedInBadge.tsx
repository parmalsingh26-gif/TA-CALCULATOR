import React, { useState, useEffect } from 'react';
import { auth } from '../firebase';
import { onAuthStateChanged } from 'firebase/auth';

/** Shows which Firebase account is active (name + email) in app headers. */
export function SignedInBadge() {
  const [primary, setPrimary] = useState('');
  const [secondary, setSecondary] = useState('');
  const [tip, setTip] = useState('');

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      if (!u) {
        setPrimary('');
        setSecondary('');
        setTip('');
        return;
      }
      const email = u.email || '';
      const name = (u.displayName || '').trim();
      if (name && email) {
        setPrimary(name);
        setSecondary(email);
        setTip(`${name} · ${email}`);
      } else {
        setPrimary(email || 'Signed in');
        setSecondary('');
        setTip(email || '');
      }
    });
  }, []);

  if (!primary) return null;

  return (
    <div
      className="min-w-0 max-w-[8rem] sm:max-w-[16rem] flex flex-col items-end justify-center text-right leading-tight shrink-0"
      title={tip}
    >
      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Signed in as</span>
      {secondary ? (
        <>
          <span className="truncate text-xs sm:text-sm font-semibold text-slate-800">{primary}</span>
          <span className="truncate text-[11px] sm:text-xs text-slate-500">{secondary}</span>
        </>
      ) : (
        <span className="truncate text-xs sm:text-sm font-semibold text-slate-800">{primary}</span>
      )}
    </div>
  );
}
