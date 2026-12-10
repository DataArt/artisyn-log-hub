# Hook keeps a session in the repo it was started in

- Hook 4.3.0: a session that moves from the repository it was launched in into another repository (a sibling or a nested checkout) keeps reporting, uploading and logging under the launch repository instead of failing its uploads.
- Sessions launched outside any git repository are no longer tracked by the new hook; older hooks keep their current behaviour.
