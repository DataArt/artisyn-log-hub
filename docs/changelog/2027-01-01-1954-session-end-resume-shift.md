# A reopened session keeps its real end time

- A session now ends at its last real activity: the last prompt, tool call or answer of the main agent. Opening an old session again, or closing its tab hours later, no longer moves it to today in the sessions list or makes its Duration longer.
- Sessions stored earlier are corrected by their next upload, or for a whole repository by recomputing its sessions.
- An open session page now loads every new upload of its session by itself, also one that does not change the end time.
- Files changed by nested sub-agents are no longer counted as outside the repository when the parent sub-agent was uploaded late.
