# OpenAPI from the existing TypeScript types

**Task:** [2026-12-22-pat-api-access-skill](../../tasks/todo/2026-12-22-pat-api-access-skill/requirements.md)
(FR-5, the documented API).

**Question:** can a complete OpenAPI document of the PAT-readable routes be built from the
controllers as they are (TypeScript interfaces and inferred return types), without a new dependency
and without rewriting the responses as classes? How much description text is missing?

## How to run

Needs `npm install` done in `server/`. From this folder:

```
node poc.mjs
```

It prints the counts and writes `out/openapi.json` (ignored by git).

## Result

**Yes.** The TypeScript compiler API, already a dev dependency of the server, resolves every route,
the inferred return types included. One run takes about 2 seconds.

| Measure | Value |
|---|---|
| Operations found (the final allowlist) | 84 |
| Named schemas | 193, no name collisions |
| Types that could not be expressed | 0; two fields are `unknown` by design (`BudgetEventDto.details`, `OtelSpanRow.attributes`) |
| Document size | 317,443 bytes, indented |
| Response fields with a JSDoc description | 307 of 1675 (1368 missing) |
| Operations with a description | 21 of 84 (63 missing) |
| Parameters with a description | 0 of 335, but only 45 distinct names |

What the types cannot tell, so the handler has to declare it:

- the query parameters of 9 routes that take the whole query object (`spend`, `otel`);
- the response of 2 routes that write to `@Res` (a session log part and the export download);
- a unique operation id: 4 handler names repeat across controllers.

`@nestjs/swagger` was not tried: it reads classes at run time, and the responses are interfaces.
