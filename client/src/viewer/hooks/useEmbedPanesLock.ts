import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { EMBED_PANES_PARAM, embedPanesHidden } from '../lib/embed-mode';

/**
 * A page the VS Code extension frames alone (`panes=0`, embed mode only — a session, a repository
 * OTEL tab) is a dead end on purpose: the panel has no app nav, so a link that left the page would
 * strand the user in a part of the app the panel cannot show properly. The first `panes=0` page a
 * frame shows locks it: a navigation to another pathname, or one that drops `panes=0`, is replaced
 * by the last allowed URL. In-page changes (session tabs, `?session=` on the same repository) stay
 * free. The extension loads a new route as a new frame, so every frame gets its own lock.
 */
export function useEmbedPanesLock(): void {
  const location = useLocation();
  const navigate = useNavigate();
  const allowed = useRef<{ pathname: string; search: string } | null>(null);

  useEffect(() => {
    const search = new URLSearchParams(location.search);
    const hidden = embedPanesHidden(search);
    const lock = allowed.current;
    if (lock === null) {
      if (hidden)
        allowed.current = {
          pathname: location.pathname,
          search: location.search,
        };
      return;
    }
    if (location.pathname === lock.pathname && hidden) {
      allowed.current = {
        pathname: location.pathname,
        search: location.search,
      };
      return;
    }
    // Left the locked page, or lost `panes=0` on it: back to the last allowed URL (same pathname
    // keeps its new query, with `panes=0` put back).
    if (location.pathname === lock.pathname) {
      search.set(EMBED_PANES_PARAM, '0');
      void navigate(
        { pathname: lock.pathname, search: `?${search.toString()}` },
        { replace: true },
      );
      return;
    }
    void navigate(
      { pathname: lock.pathname, search: lock.search },
      { replace: true },
    );
  }, [location.pathname, location.search, navigate]);
}
