# Very large session transcripts

- Transcripts of several hundred megabytes are now processed, shown, exported and imported on a small
  server: logs are stored in blocks of about 4 MB, and memory use no longer grows with their size.
- The Logs tab shows prompts while a long log is still loading, with its progress.
- Large sessions open several times faster: the time to process a log in the browser no longer grows with
  the number of prompts times the number of lines.
- A failed upload names the session, its size and the reason. A single line over `LOGS_MAX_LINE_MB`
  (default 16) fails at once.
- The default size limit for one file in an imported archive (`IMPORT_MAX_ENTRY_BYTES`) is now 2,500 MiB.
- The session page no longer crashes on a compaction record without token counts.
- The server no longer runs out of memory in a 448 MB container when a session has PowerShell calls.
- **Before you upgrade, back up the database, `.env` and the data folder.** A background job moves stored
  logs to blocks, and older versions cannot read them. Keep as much disk space free as the database uses
  now until the job has finished; **Admin → System** shows its progress.
