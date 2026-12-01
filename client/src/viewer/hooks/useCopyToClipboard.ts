import { useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/copyText';

export function useCopyToClipboard(
  text: string,
  resetMs = 1500,
): {
  copied: boolean;
  copy: () => void;
} {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await copyText(text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), resetMs);
    } catch {
      /* clipboard not available */
    }
  };

  return { copied, copy };
}
