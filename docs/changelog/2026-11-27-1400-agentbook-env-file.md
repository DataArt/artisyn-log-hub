# AgentBook Variables: values already in the project's env file

A project can name an env file in `customizations.agentbook.envFile`. Variables it gives a value
show "set in <file>" in Variables, are not counted as still needed, and are not passed to the
laptops while empty, so the project's tools read the file. AgentBook reads only the names, never
the values.
