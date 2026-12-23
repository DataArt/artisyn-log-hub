import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { MAX_REPO_URL_LENGTH } from '../m2m-repo-url';

export class M2mRepoUrlDto {
  /**
   * Address of the git remote, at most 2000 characters: `https://…`, `http://…`, `ssh://…` or
   * `git@host:path`. Different forms of one address are the same repository.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_REPO_URL_LENGTH)
  repoUrl: string;
}
