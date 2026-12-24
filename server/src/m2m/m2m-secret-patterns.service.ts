import { Injectable } from '@nestjs/common';
import type { TeamSecretPatternRow } from '../secrets/secret-audit.types';
import {
  isSamePattern,
  parseTeamPatternBody,
} from '../secrets/secret-team.service';
import type { M2mRequest } from './m2m-auth.middleware';
import { refuseAfterRace } from './m2m-create';
import { m2mConflict, m2mNotFound, orNotFound } from './m2m-errors';
import { M2mWriteService } from './m2m-write.service';
import type { OpenLevel } from './m2m-setting-levels.service';

/** The patterns of one team or repository. `Saved` is what its UI routes answer to a save. */
export interface M2mPatternSet<Saved> {
  /** Names the team or repository in the log. */
  label: string;
  list(): Promise<TeamSecretPatternRow[]>;
  create(body: unknown): Promise<Saved>;
  update(patternId: number, body: unknown): Promise<Saved>;
  remove(patternId: number): Promise<void>;
  /** The answer to a save that changed nothing. */
  unchanged(patternId: number): Promise<Saved>;
}

function patternNotFound() {
  return m2mNotFound('pattern_not_found', 'There is no such pattern here');
}

/** The changing secret-pattern calls, the same for a team and a user's repository. */
@Injectable()
export class M2mSecretPatternsService {
  constructor(private readonly writes: M2mWriteService) {}

  create<Saved>(
    req: M2mRequest,
    open: OpenLevel<M2mPatternSet<Saved>>,
    body: unknown,
  ): Promise<Saved> {
    return refuseAfterRace(
      () =>
        this.writes.run(req, 'secret-pattern.create', async () => {
          const set = await open(req);
          const { name } = parseTeamPatternBody(body);
          const target = `${name} → ${set.label}`;
          this.writes.setTarget(req, target);
          await refuseNameTaken(set, name);
          return { result: await set.create(body), target, changed: true };
        }),
      async () =>
        refuseNameTaken(await open(), parseTeamPatternBody(body).name),
    );
  }

  update<Saved>(
    req: M2mRequest,
    open: OpenLevel<M2mPatternSet<Saved>>,
    patternId: number,
    body: unknown,
  ): Promise<Saved> {
    return refuseAfterRace(
      () =>
        this.writes.run(req, 'secret-pattern.update', async () => {
          const set = await open(req);
          const input = parseTeamPatternBody(body);
          const target = `${input.name} → ${set.label}`;
          this.writes.setTarget(req, target);
          const before = await requirePattern(set, patternId);
          if (isSamePattern(before, input)) {
            const result = await set.unchanged(patternId);
            return { result, target, changed: false };
          }
          await refuseNameTaken(set, input.name, patternId);
          const result = await orNotFound(patternNotFound(), () =>
            set.update(patternId, body),
          );
          return { result, target, changed: true };
        }),
      async () =>
        refuseNameTaken(
          await open(),
          parseTeamPatternBody(body).name,
          patternId,
        ),
    );
  }

  remove<Saved>(
    req: M2mRequest,
    open: OpenLevel<M2mPatternSet<Saved>>,
    patternId: number,
  ): Promise<void> {
    return this.writes.run(req, 'secret-pattern.delete', async () => {
      const set = await open(req);
      const { name } = await requirePattern(set, patternId);
      const target = `${name} → ${set.label}`;
      this.writes.setTarget(req, target);
      await orNotFound(patternNotFound(), () => set.remove(patternId));
      return { result: undefined, target, changed: true };
    });
  }
}

async function requirePattern<Saved>(
  set: M2mPatternSet<Saved>,
  patternId: number,
): Promise<TeamSecretPatternRow> {
  const patterns = await set.list();
  const pattern = patterns.find(({ id }) => id === patternId);
  if (pattern === undefined) throw patternNotFound();
  return pattern;
}

/** `exceptId` is the pattern being changed: its own name is not taken. */
async function refuseNameTaken<Saved>(
  set: M2mPatternSet<Saved>,
  name: string,
  exceptId?: number,
): Promise<void> {
  const patterns = await set.list();
  const existing = patterns.find(
    (pattern) => pattern.name === name && pattern.id !== exceptId,
  );
  if (existing === undefined) return;
  throw m2mConflict(
    'pattern_exists',
    'There is already a pattern with this name here',
    existing,
  );
}
