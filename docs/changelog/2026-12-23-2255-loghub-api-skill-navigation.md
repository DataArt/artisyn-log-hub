# The loghub-api Skill Finds Answers Faster, and Work Time Filters Work

- **Work Time** no longer fails with a server error when it is filtered by user or by branch.
- The API reference says what work time counts, what it leaves out and where it is approximate.
- The `loghub-api` skill (hook 5.4.0) finds the right API route with a built-in search, knows what "how long" and "latest" mean, and can use a token from a file you already have, making sure that git ignores it. It remembers the connection, so later sessions do not ask for the token file again.
