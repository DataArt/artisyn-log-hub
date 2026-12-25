# Less background database load

An idle server no longer looks through the table of transcript request ids every few seconds, and it checks for
leftovers of deleted sessions once an hour instead of every minute when there is nothing to clean up.
