# Sessions from VS Code on Windows no longer go missing

- On Windows the hook could stop uploading transcripts without any error: VS Code reports the project as `d:\...`, while Claude Code keeps its transcripts in a folder named with `D`. Such sessions did not appear in Log Hub. Hook 5.6.1 finds the folder whatever the letter case and uploads the missed sessions after the next answer of Claude; reinstall the hook to get it.
- The hook log now says how many transcripts were found and whether the current one is among them.
