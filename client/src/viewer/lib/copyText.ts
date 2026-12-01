/**
 * Copies text to the clipboard.
 *
 * `navigator.clipboard` exists only in a secure context (HTTPS or localhost).
 * Log Hub is often opened over plain HTTP on a LAN address
 * (e.g. http://10.1.1.120:5003), where it is undefined — so fall back to the
 * legacy `execCommand('copy')` on a temporary textarea, which still works
 * there inside a user gesture.
 */
export async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fall through to the legacy path */
    }
  }
  legacyCopy(text);
}

function legacyCopy(text: string): void {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '0';
  ta.style.left = '0';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  // Inside a modal dialog a focus trap may steal focus from a node outside
  // it, so attach next to the active element when possible.
  const host =
    document.activeElement?.closest('[role="dialog"]') ?? document.body;
  host.appendChild(ta);
  const prevFocus = document.activeElement as HTMLElement | null;
  ta.focus();
  ta.select();
  try {
    const ok = document.execCommand('copy');
    if (!ok) throw new Error('copy command was rejected');
  } finally {
    host.removeChild(ta);
    prevFocus?.focus();
  }
}
