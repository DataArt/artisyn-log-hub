import { createContext, useContext, type ReactNode } from 'react';
import type {
  RepoExposure,
  SessionSecretFinding,
} from '../../../../models/secrets';
import type { SecretOkApi } from './SecretFindingActions';

/**
 * The session's findings as the Logs view places them (FR-17): per rendered turn and per
 * `tool_use` id, with the finding the strip's prev/next currently points at. Provided by
 * `SessionLogView` for the session owner only; null everywhere else, so the turn markers and the
 * red MCP call card draw nothing outside the owner's Logs tab.
 */
export interface SecretLogMarkers {
  /** Every finding of the session tree, in strip order. */
  findings: SessionSecretFinding[];
  byTurn: ReadonlyMap<number, SessionSecretFinding[]>;
  byToolUse: ReadonlyMap<string, SessionSecretFinding[]>;
  /** The finding the strip points at (`findingKey`), if any. */
  focusedKey: string | null;
  /** Points the strip at a finding and scrolls its marker into view. */
  focus: (findingKey: string) => void;
  ok: SecretOkApi;
  repoId: number;
  teamId?: number;
  /** The session's loudest repository (key-file wording). */
  repo: RepoExposure | null;
}

const Ctx = createContext<SecretLogMarkers | null>(null);

export function SecretLogMarkersProvider({
  value,
  children,
}: {
  value: SecretLogMarkers | null;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSecretLogMarkersContext(): SecretLogMarkers | null {
  return useContext(Ctx);
}
