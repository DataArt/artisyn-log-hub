# Site deploy no longer fails intermittently

The GitHub Pages workflow now builds and deploys in separate jobs, so the deploy step no longer fails with "No artifacts named github-pages were found".
