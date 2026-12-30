'use client';

// /hq: the Sign out button in the top bar (ends the session, back to the sign-in page).

export function SignOut({ className }: { className?: string }) {
  async function signOut() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/';
  }
  return <button type="button" className={className} onClick={signOut}>Sign out</button>;
}
