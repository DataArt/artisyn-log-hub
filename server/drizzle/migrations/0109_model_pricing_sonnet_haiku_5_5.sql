-- Price Claude Sonnet 5.5 and Claude Haiku 5.5. No earlier migration seeds them, so an
-- installation that never ran the daily Anthropic fetch (offline / network-isolated, or
-- sessions older than the first fetch) resolved both to 'unknown-model' and showed no
-- transcript cost. Claude Code 2.1.341 made auto mode work on both models, so they are in
-- real use.
--
-- Sources (fetched directly on 2026-12-10, per docs/knowledgebase/model-pricing-research.md):
--   * https://platform.claude.com/docs/en/docs/about-claude/pricing
--   * https://platform.claude.com/docs/en/docs/about-claude/models/overview
--
--   Claude Sonnet 5.5 — $2 / $10 per MTok, 5m cache write $2.50, 1h cache write $4,
--                       cache hits $0.10 (0.05x, per the page's footnote 2), 1M context,
--                       no long-context surcharge, no prompt-length tiers.
--   Claude Haiku 5.5  — priced by prompt length (the only current model that is):
--                         prompts up to 100,000 tokens: $0.10 / $0.50, 5m write $0.125,
--                           1h write $0.20, cache hits $0.01 (standard 0.1x);
--                         prompts over 100,000 tokens: $0.50 / $2.50, 5m write $0.625,
--                           1h write $1, cache hits $0.05.
--                       The page counts all input tokens (cache reads and writes included)
--                       toward the prompt length — the same prompt size the `tiers` rule in
--                       @loghub/pricing uses ("strictly greater than aboveTokens"). 1M context.
--   Both use the current tokenizer (Opus 4.7 and later), so chars_per_token = 2.700 like
--   claude-sonnet-5 / claude-fable-5-2. Web search is $10 per 1,000 searches = 0.01.
--
-- effective_from follows 0064's rule: retirement is committed at >= 12 months from release.
-- The overview page says Sonnet 5.5 retires "not sooner than September 28, 2027" and
-- Haiku 5.5 "not sooner than October 7, 2027", so the rows start 2026-09-28 / 2026-10-07.
--
-- Reference table only — no user, session or stats row is touched, no DDL runs here.
--
-- Online installations may already hold a row for these ids, written by the daily Anthropic
-- fetch (source 'anthropic', effective_from = the fetch day; its parser already reads the
-- Haiku 5.5 tier pair, see docs/knowledgebase/algorithms/anthropic-pricing-parse.md) or by an
-- admin (manual price or override). Rules this file follows so it never fights them:
--   * ON CONFLICT DO NOTHING: an existing row on the same effective_from — whatever its
--     source — is kept. A fetch or admin row dated later stays the effective one, as it is
--     newer; this row only prices the sessions that ran before it.
--   * The fetch does not know chars_per_token / context_length for a model it has never
--     seen, so its rows carry NULL there. Step 2 fills only those NULLs; no rate changes.

-- 1) The price rows.
INSERT INTO model_pricing (
  model_id, price_in, price_out, price_cache_r, price_cache_w,
  price_cache_w_5m, price_cache_w_1h, price_web_search,
  chars_per_token, context_length, currency, effective_from, source, tiers
) VALUES
  ('claude-sonnet-5-5', 2.000000, 10.000000, 0.100000, 2.500000,
   2.500000, 4.000000, 0.010000, 2.700, 1000000, 'USD', DATE '2026-09-28', 'anthropic',
   NULL),
  ('claude-haiku-5-5',  0.100000, 0.500000, 0.010000, 0.125000,
   0.125000, 0.200000, 0.010000, 2.700, 1000000, 'USD', DATE '2026-10-07', 'anthropic',
   '[{"aboveTokens": 100000, "priceIn": 0.5, "priceOut": 2.5, "priceCacheR": 0.05, "priceCacheW5m": 0.625, "priceCacheW1h": 1}]'::jsonb)
ON CONFLICT (model_id, effective_from) DO NOTHING;

-- 2) Fill the estimation-only columns on rows the daily fetch wrote before this migration ran.
UPDATE model_pricing
SET chars_per_token = COALESCE(chars_per_token, 2.700),
    context_length  = COALESCE(context_length, 1000000)
WHERE model_id IN ('claude-sonnet-5-5', 'claude-haiku-5-5')
  AND (chars_per_token IS NULL OR context_length IS NULL);

-- 3) Re-price the stored session costs these rows now cover. A runtime pricing write does this
--    through markModelSessionsStale() (server/src/model-pricing/session-cost-invalidation.ts);
--    a migration bypasses it, so without this step sessions already stored as 'unknown-model'
--    would stay unpriced until their next ingest. Same predicate as that function: same model,
--    price_date on or after the new row, and no other row of the model taking effect in
--    (effective_from, price_date] (that row, not this one, prices such a session). Targeted —
--    only sessions on these two models — and the recompute itself is done by the
--    SessionCostRecomputeService sweeper in batches after start, not here.
UPDATE session_costs sc
   SET stale = true
  FROM (VALUES ('claude-sonnet-5-5', DATE '2026-09-28'),
               ('claude-haiku-5-5',  DATE '2026-10-07')) AS n(model_id, effective_from)
 WHERE sc.model_id = n.model_id
   AND sc.price_date >= n.effective_from
   AND NOT sc.stale
   AND NOT EXISTS (
     SELECT 1 FROM model_pricing mp
      WHERE mp.model_id = n.model_id
        AND mp.effective_from > n.effective_from
        AND mp.effective_from <= sc.price_date
   );
