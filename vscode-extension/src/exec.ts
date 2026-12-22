import { execFile, spawn, type ChildProcess } from 'node:child_process';

export interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/**
 * Runs a program without a shell and never throws: a missing program, a non-zero exit or a
 * timeout all come back as `ok: false`. For short probes only (no streaming).
 */
export function run(
  file: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number; windowsVerbatimArguments?: boolean } = {},
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 10_000,
        windowsHide: true,
        windowsVerbatimArguments: options.windowsVerbatimArguments,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        resolve({ ok: error === null, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

export interface StreamOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Every output line, both streams, without the line break. */
  onLine: (line: string, stream: 'stdout' | 'stderr') => void;
  /** When given, stdout is written here instead of being split into lines (e.g. a `pg_dump` file). */
  stdoutSink?: NodeJS.WritableStream;
  /** When given, written to stdin, which is then closed (answers a prompt without a TTY). */
  input?: string;
  /** Passed to `spawn` (a `cmd.exe /s /c "…"` command line built by the caller). */
  windowsVerbatimArguments?: boolean;
}

export interface StreamResult {
  /** Exit code; `null` when the program could not start or was killed by a signal. */
  code: number | null;
  /** Why the program could not start (e.g. not found), else `null`. */
  startError: string | null;
}

/** Colour / cursor escape sequences (docker compose progress output). */
const ANSI_RE = /\u001b\[[0-9;?]*[A-Za-z]/g;

function lineSplitter(emit: (line: string) => void): { push(chunk: Buffer | string): void; flush(): void } {
  let rest = '';
  return {
    push(chunk) {
      const parts = (rest + chunk.toString()).split(/\r\n|\n|\r/);
      rest = parts.pop() ?? '';
      for (const part of parts) emit(part.replace(ANSI_RE, ''));
    },
    flush() {
      if (rest !== '') emit(rest.replace(ANSI_RE, ''));
      rest = '';
    },
  };
}

/**
 * Runs a long program without a shell, streaming its output line by line, with stdin closed (no
 * TTY, no prompt can wait) or fed `input` and then closed. Never throws; resolves once the program and any stdout sink finished.
 */
export function runStreaming(file: string, args: string[], options: StreamOptions): Promise<StreamResult> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: StreamResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let child: ChildProcess;
    try {
      child = spawn(file, args, {
        cwd: options.cwd,
        env: options.env,
        windowsHide: true,
        windowsVerbatimArguments: options.windowsVerbatimArguments,
        stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      done({ code: null, startError: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (options.input !== undefined && child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(options.input);
    }
    const out = lineSplitter((line) => options.onLine(line, 'stdout'));
    const err = lineSplitter((line) => options.onLine(line, 'stderr'));
    const sink = options.stdoutSink;
    const sinkFinished: Promise<void> = sink
      ? new Promise((res) => {
          sink.once('finish', () => res());
          sink.once('error', () => res());
        })
      : Promise.resolve();
    if (sink && child.stdout) child.stdout.pipe(sink);
    else child.stdout?.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk));
    child.once('error', (error) => {
      if (sink) sink.end();
      done({ code: null, startError: error.message });
    });
    child.once('close', (code) => {
      out.flush();
      err.flush();
      void sinkFinished.then(() => done({ code, startError: null }));
    });
  });
}
