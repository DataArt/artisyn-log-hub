# Sizing the Server

How big a machine Log Hub needs for a team, what was measured, and how to tell that a server is
too small.

## Recommendations

**Log Hub is not demanding.** In the test below, a Raspberry Pi 3 kept up with 10 simulated
developers plus one real, very heavy one. The Pi had 1 GB RAM, an SD card and a weak power supply
that throttled its CPU to 600 MHz. That is the measured **minimum** for 10 people, and at 10 the Pi
was at its limit:

- uploads waited up to 3–4 minutes before they were processed;
- one more heavy user or a busy hour would have tipped it over.

For 1–3 people the same board has plenty of room.

The table gives both columns:

- **Minimum:** what works, with no headroom.
- **Recommended:** what to choose when you size a machine on purpose. It leaves room for bursts,
  heavy users and growth, and keeps the upload queue short.

Both assume each developer sends a prompt about every 5 minutes during the working day, with OTEL
telemetry on, and that a few people open the UI each day.

| Team | Minimum (works, no headroom) | Recommended | Disk (30-day retention) |
|---|---|---|---|
| 1–3 | Raspberry Pi 3: 2 slow cores are enough, 1 GB RAM (measured) | the same; it has plenty of room | 32 GB, an SD card works |
| up to 10 | Raspberry Pi 3: 1 GB RAM (measured, at its limit) | 2 modern cores, 2 GB RAM | 40 GB SSD |
| up to 50 | not measured | 4 modern cores, 8 GB RAM (estimate) | 200 GB SSD |
| 100 and more | not measured | 8 modern cores, 16 GB RAM, consider a separate PostgreSQL (estimate) | 400 GB+ SSD |

**How the estimates scale.** Work grows roughly in line with the number of active developers. The
CPU and RAM columns do not grow as fast, because a modern x86 core does several times the work of a
throttled Pi 3 core, and on the Pi the limit was memory rather than CPU (see below). Treat the 50 and 100 rows as
a starting point, and watch the signs in [Is the server too small?](#is-the-server-too-small).

**RAM.** The RAM figures are for the whole host: Log Hub and PostgreSQL on the same machine, as in
the release kit.

**Disk.** One very heavy developer (long sessions, many agents) grew the database by about 120 MB
a day. That figure was measured on the Pi over 17 days. An ordinary developer uses less; the table
assumes about 60 MB a day on average. To size your own disk:

1. Multiply the number of developers by the daily growth.
2. Multiply that by the retention period (`SESSION_RETENTION_DAYS`, default 30 days).
3. Add about half again for backups.

If most of your team works like the heavy developer, double the disk. An SD card works for a few
people, though it is the slowest and least durable part of a Pi. In the test it was not the
limit. For a larger team use an SSD, because the database and the upload queue write a lot.

## What was measured

A load generator (`scripts/load-test/`) played developers. Their hooks send the same requests a
real hook sends:

- **On each prompt:** the session's artisyn log and the new transcript lines.
- **While Claude works:** a realtime OTEL batch every 5 seconds. A turn lasts about 90 seconds.
- **When the turn ends:** the rest of the transcript, the hook's config checks and, now and then, a
  sub-agent transcript.

Each simulated developer sent a prompt every 5 minutes on average, with random gaps. One simulated
viewer browsed the whole time: the repository, its session list, one session, the analytics
timeline and the 15-second session poll. That is a heavier UI load than a few visits a day. One
real, very active developer also kept working on the same server throughout.

The machine was a **Raspberry Pi 3 Model B**: 4 ARM cores at 1.2 GHz, 1 GB RAM (about 900 MiB
usable) and an SD card. Log Hub ran in a container limited to 448 MiB, with PostgreSQL in another
container. Its power supply was too weak, so the CPU often ran at 600 MHz.

Each step ran 15 minutes. The first 3 minutes of a step are left out of the figures below. "+1
heavy" is the real developer.

| Developers | Worker processes | Requests | Host CPU (avg) | Upload queue | Result |
|---|---|---|---|---|---|
| 5 + 1 heavy | 3 | – | 75–85 % | oldest up to 8.5 min and growing, swap full; uploads took up to 42 s (p95) | **too much** |
| 5 + 1 heavy | 1 | 34 / min | 54 % | up to 18 waiting, oldest ~3 min, drained | keeps up |
| 10 + 1 heavy | 1 | 50 / min | 66 % | up to 46 waiting, oldest ~3.5 min, drained | keeps up, no headroom |
| 20 + 1 heavy | 1 | 103 / min | 67 % | ~290 waiting, oldest 10 min and growing | **too much** |

No request failed at any step. A server that falls behind still accepts every upload; it only
processes them later.

What it showed:

- **Memory comes first.** With three worker processes in a 448 MiB container, the Pi ran out of
  memory, swapped to the SD card and fell behind with only five developers. With one worker
  process, the same Pi kept up with ten. Since this measurement, Log Hub picks the number of worker
  processes from memory as well as CPUs, so a machine like this gets one worker without any
  setting (see [Worker processes](#worker-processes)).
- **At 20 developers it was memory again, not CPU.** The Pi has 4 cores, but 1 GB fits only one
  worker process, and one worker could not process uploads as fast as they arrived. The host's CPU
  was not fully busy (67 %, the same as at 10), so the cores were not the limit. That is why the
  recommendations ask for only 2 cores up to 10 people and put the weight on memory. The test did not check whether a second
  worker with more memory would have kept up.
- **Long sessions are expensive.** A very long session (hours, many agents) re-sends a large
  artisyn log on every prompt, so it costs as much as several ordinary sessions. Size for your
  heaviest users, not the average.

## Very large transcripts

A session transcript of several hundred megabytes does not need a bigger server, only more time. We
measured it with Log Hub in a container limited to 448 MB (one worker process) and PostgreSQL in one
limited to 512 MB, on a fast desktop machine. A slower CPU or disk takes longer.

| Transcript | Processing after the upload | Log Hub, peak memory | PostgreSQL, peak memory | Logs tab fully loaded |
|---|---|---|---|---|
| 50 MB | 3 s | 331 MB | 153 MB | 2 s |
| 350 MB | 20 s | 331 MB | 232 MB | 14–26 s |
| 600 MB | 36 s | 363 MB | 230 MB | 72–76 s |

The peaks cover upload, processing, the background jobs, reading, export and import. The Logs tab
shows prompts while the rest of the log still loads. Its loading time grows faster than the size
of the log.

## Worker processes

The server runs as several worker processes. The default count is one per two CPU cores, at
least 3 and at most 15, but never more than one per 512 MiB of memory. Under ingest a worker uses
60–215 MiB, so 512 MiB per worker leaves room for peaks. The memory counted is the container's
limit when one is set, or else the machine's RAM.

The floor of 3 means a small machine with enough memory runs more workers than half its cores.
Examples:

| Machine | Workers |
|---|---|
| a 1 GB Pi (about 900 MiB usable), or a 448 MiB container | 1 |
| 8 cores, 1.1 GB | 2 (memory limits it) |
| 2 cores, 2 GB | 3 |
| 16 cores, 32 GB | 8 |

A container limited to exactly 1 GiB runs 2 workers.

To set the count yourself, put `LOGHUB_WORKERS=<1-15>` in `.env` and restart. **Admin → System
Info** shows how many workers are running.

## Is the server too small?

- **Admin → Upload Queue.** During bursts a few minutes of waiting is normal; the passing steps
  above had files waiting up to 3–4 minutes. The sign of a server that is too small is a queue that
  keeps growing and does not drain between bursts. The session view then shows that derived
  figures are lagging behind the uploads.
- **Memory.** The host using swap, or the app container near its memory limit, comes before
  everything else gets slow. Give it more memory, or lower `LOGHUB_WORKERS`.
- **Pages.** Session lists and session views that take several seconds to open, when they used to
  open quickly, point the same way.

## Measuring your own server

The load generator is in the Log Hub source repository (`scripts/load-test/`), not in the release
kit. You need:

- Node.js 20 or newer, on any machine that can reach the server;
- a dedicated admin account on the server.

The generator writes only to repositories under `git.loadtest.invalid`, and its `--cleanup` option
deletes them afterwards. Its header comment lists the options. A run in steps of 5, 10 and 20
simulated developers takes about 45 minutes.
