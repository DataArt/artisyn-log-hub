import { BadRequestException } from '@nestjs/common';
import type { RepoConfigJson } from '../database/schema';

/**
 * The `config` of a repository-settings body: null or an object, whose fields
 * `RepositoriesService.validateConfig` checks.
 */
export function parseRepositorySettingsBody(
  body: unknown,
): RepoConfigJson | null {
  const config =
    typeof body === 'object' && body !== null && 'config' in body
      ? body.config
      : undefined;
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw new BadRequestException({
      error: 'validation_failed',
      message: 'config must be an object, or null to delete the settings',
    });
  }
  return config as RepoConfigJson | null;
}

export function repositorySettingsTarget(
  label: string,
  config: RepoConfigJson | null,
): string {
  return config === null ? `${label} (reset)` : label;
}
