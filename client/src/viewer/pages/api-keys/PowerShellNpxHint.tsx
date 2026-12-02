// Windows PowerShell runs `npx` through `npx.ps1`, which a restrictive
// execution policy blocks ("running scripts is disabled on this system").
// `npx.cmd` is the same npx without the .ps1 wrapper, so it needs no policy
// change. Shown as a hint instead of rewriting the command, because the
// copied command must keep working on macOS, Linux and WSL.
export function PowerShellNpxHint() {
  return (
    <p className="text-xs text-muted-foreground max-w-2xl">
      Windows PowerShell says{' '}
      <span className="italic">running scripts is disabled on this system</span>
      ? Replace{' '}
      <code className="font-mono bg-muted px-1 py-0.5 rounded">npx</code> with{' '}
      <code className="font-mono bg-muted px-1 py-0.5 rounded">npx.cmd</code> at
      the start of the command — no policy change needed.
    </p>
  );
}
