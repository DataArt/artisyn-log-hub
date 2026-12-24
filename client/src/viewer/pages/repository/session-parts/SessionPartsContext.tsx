import { createContext, useContext, type ReactNode } from 'react';
import type { SessionLogsData } from '../../../api';
import type { LogLoadStore } from './log-load-store';

/**
 * On-demand loading of a session's log parts (impl-plan DD-30a): the root parts load with the
 * session, sub-agent parts only when a view asks for them.
 */
export interface SessionPartsValue {
  /** Loads one sub-agent's part (`id` is the bare agent id), plus its descendants when asked. */
  requestAgent(id: string, withDescendants: boolean): Promise<void>;
  /** Loads every part of the session tree. */
  requestAll(): Promise<void>;
  /** Parts with a body in hand (root parts included). */
  loaded: number;
  /** Parts in the manifest. */
  total: number;
  /** True once every part of the manifest is loaded. */
  allLoaded: boolean;
  /** The manifest or a part could not be loaded. */
  error: Error | null;
  /** Loads again what failed; blocks already loaded are kept. */
  retry(): void;
  /** Progress of the logs that load in blocks; null outside a provider. */
  logLoad: LogLoadStore | null;
  /**
   * The first part of a root log that is still loading in blocks. For the Logs tab only: every
   * other view needs the complete log.
   */
  partialLogs: SessionLogsData | undefined;
}

const resolved = (): Promise<void> => Promise.resolve();

/** Outside a provider nothing loads lazily: every request resolves at once. */
const DEFAULT_VALUE: SessionPartsValue = {
  requestAgent: resolved,
  requestAll: resolved,
  loaded: 0,
  total: 0,
  allLoaded: true,
  error: null,
  retry: () => undefined,
  logLoad: null,
  partialLogs: undefined,
};

const SessionPartsContext = createContext<SessionPartsValue>(DEFAULT_VALUE);

export function SessionPartsProvider({
  value,
  children,
}: {
  value: SessionPartsValue;
  children: ReactNode;
}) {
  return (
    <SessionPartsContext.Provider value={value}>
      {children}
    </SessionPartsContext.Provider>
  );
}

export function useSessionParts(): SessionPartsValue {
  return useContext(SessionPartsContext);
}
