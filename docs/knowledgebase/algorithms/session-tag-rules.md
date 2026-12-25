---
type: "Algorithm"
title: "Session tag rules: the tag expression of a team-repository link"
description: "How the expression of a session rule (env=stand and not variant=v2) is parsed, printed and evaluated against a session's tags, and which tags are named as the reason."
tags: [algorithm, teams, tags]
generated: { by: "claude-code", at: "2026-12-25T12:00:00+04:00" }
reviewed: no
reviewer: none
---

# Session tag rules: the tag expression of a team-repository link

## Purpose

A team's link to a repository can be limited to a part of its sessions by rules. The condition of a
rule is a boolean expression over session tags. This doc defines how the text is read, when it is
true for a session, and which of the session's tags are given as the reason.

## Code

- Implementation: `packages/session-rules/src/` (`@loghub/session-rules`): `parse.ts`
  (`parseTagExpression`), `print.ts` (`printTagExpression`), `match.ts` (`matchTagExpression`,
  `testedTags`, `firstMatch`), `expression.ts` (`TagExpr`, the limits, characters that need no
  quotes).
- Twins: none; the server and the client import the package.
- Test: `server/src/logs/session-rules/session-tag-rules.algo.spec.ts`

## Rules

1. **Words.** Whitespace separates and is otherwise ignored, around `=` too. A bare word consists of
   letters and digits of any alphabet and `. _ - / :`. Any other text is written in double quotes,
   where `\"` is a quote and `\\` is a backslash; another character after a backslash, and a null
   character, are errors. A bare `and`, `or` or `not` in any letter case is an operator; in quotes
   it is plain text.
2. **Tag test.** `key=value`, or `key=*` for any value. The key is not empty; the value may be empty
   in quotes. Only a bare `*` that is the whole value means "any"; `"*"` is the one-character value.
3. **Precedence.** Parentheses, then `not`, then `and`, then `or`.
4. **Tree.** A chain of one operator is one list. Parentheses around the same operator are dropped:
   `a=1 and (b=2 and c=3)` is one `and` of three terms.
5. **Errors.** The text is read from left to right and the first error is reported as a message and
   a position: the 0-based offset (in UTF-16 units) of the character or word that does not fit, the
   opening quote when the closing one is missing, or the text length when the text ends too early.
   An empty or blank text is an error at 0. Nothing is thrown.
6. **Printing.** Operators in lower case, single spaces, no spaces around `=`. An operand is put in
   parentheses only when it binds weaker than the operator around it. A key or value is quoted only
   when it is empty, a keyword, or has a character that rule 1 does not allow bare. A group of one
   term prints as that term. The printed text of a parsed expression parses back to the same tree.
7. **Matching.** A session has a set of values per key. `key=value` is true when the set has exactly
   that value (case-sensitive, key and value), `key=*` when the set is not empty: in effect `exists(key)`. `not`, `and` and
   `or` have their usual meaning.
8. **Reason** (`testedTags`). The present tags that made the expression true, in the order the
   expression tests them, each once:
   - a tag test that has to be true names its value, or all values of the key in sorted order for `*`;
   - a tag test that has to be false names nothing;
   - `not` swaps "has to be true" and "has to be false" for what is inside it;
   - `and` / `or` take only the operands that have the result the whole list has to have.

   The list is empty when the expression is false, and when it is true only because a tag is absent.
9. **First match** (`firstMatch`). The rules of a link are tried in order; the result is the index
   of the first true one with its reason, or `null`.
10. **Limits.** They only guard against breakage: `MAX_EXPRESSION_LENGTH` = 10,000 characters (error
    at position 10,000), `MAX_NESTING_LEVELS` = 100, where every open `(` and every `not` in front of
    a term is one level (error at the one that exceeds it). `MAX_RULES_PER_LINK` = 200 is exported
    for the code that saves the rules.

## Edge cases

- Operators in any letter case: ST-05. Whitespace and line breaks: ST-06.
- Quotes and escapes: ST-07 to ST-10. Quoted `*`: ST-11. Empty value: ST-12. Empty key: ST-50.
- Letter case of keys and values: ST-20, ST-21.
- Several values of one key: ST-22, ST-24, ST-25, ST-29.
- A session without tags: ST-16, ST-31. A link without rules: ST-32.
- Match only through `not`: ST-16, ST-26, ST-28. Double `not`: ST-27.
- `*` inside a value or as a key: ST-48, ST-49.
- Several errors in one text: ST-51.
- Limits, on both sides: ST-52 and ST-53 (length), ST-54 to ST-56 (nesting). Groups side by side do
  not add up: ST-57.

## Examples

`input` has one of three shapes:

- `text` with optional `tags` (key to list of values, none when absent): the text is parsed. A valid
  one gives `ok`, `expr`, `print`, `match` and `tested`; an invalid one gives `ok`, `message` and
  `position`. A long text is a list of parts, where `[part, n]` is the part repeated `n` times. The
  test also checks the round trip of rule 6 for every valid text.
- `expr`: a tree that is only printed, giving `print`.
- `rules` (texts) with `tags`: gives `first`, the result of rule 9.

`expected` lists the keys the row pins.

Rows (57): [`docs/algorithm-examples/session-tag-rules.json`](../../algorithm-examples/session-tag-rules.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- `and` and `or` with equal precedence, read left to right -> ST-17.
- `not` applied to the whole rest of the expression -> ST-19.
- Only the last value of a key kept -> ST-24.
- Tags compared without letter case -> ST-20, ST-21.
- Quoted `*` read as "any value" -> ST-11.
- The reason lists every tested tag the session has -> ST-28.
- The nesting level is not lowered after a group -> ST-57.
- The whole text is split into words before parsing, so a later bad character is reported first
  -> ST-51.

## Where the result is visible

- Team → **Repositories** tab: the rule texts of a filtered link and the rules dialog, with its
  error message for an invalid expression.
- Every team view of the repository: which sessions are in it.
- Session → **Summary** tab: the banner for the team's owner and managers names the matching rule and
  its tags.
