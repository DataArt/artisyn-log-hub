# Release pipeline: the install-kit step no longer hangs

The release build stops the hook build's esbuild service once it is done and no longer lets a leftover child process keep the "Build the install kit" step open, which had cancelled the 1.6.11 release; a stuck kit build now fails within 5 minutes and can be re-run.
