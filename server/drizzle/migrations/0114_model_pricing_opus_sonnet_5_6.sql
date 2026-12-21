-- Price Claude Opus 5.6 and Claude Sonnet 5.6. Claude Code 2.1.354 made them the default
-- models on most plans, Vertex and most Bedrock regions, so they are in real use from the day
-- they shipped. An installation without the daily Anthropic fetch (offline / network-isolated)
-- would resolve both to 'unknown-model' and show no transcript cost.
--
-- Sources (fetched directly on 2026-12-21, per docs/knowledgebase/model-pricing-research.md):
--   * https://platform.claude.com/docs/en/docs/about-claude/pricing
--   * https://platform.claude.com/docs/en/docs/about-claude/models/overview
--
--   Claude Opus 5.6   — $4 / $20 per MTok, 5m cache write $5, 1h cache write $8,
--                       cache hits $0.20 (0.05x, per the page's footnote 2), 1M context,
--                       no long-context surcharge, no prompt-length tiers.
--   Claude Sonnet 5.6 — $2 / $10 per MTok, 5m cache write $2.50, 1h cache write $4,
--                       cache hits $0.10 (0.05x, footnote 2), 1M context, no surcharge, no tiers.
--   Same rates as Opus 5.5 / Sonnet 5.5. Fast mode (Opus 5.6: $8 / $40) is the existing 2x
--   FAST_MODE_MULTIPLIER in @loghub/pricing, not a stored rate. Both use the current tokenizer
--   (Opus 4.7 and later), so chars_per_token = 2.700 like claude-opus-5-5 / claude-sonnet-5-5.
--   Web search is $10 per 1,000 searches = 0.01.
--
-- effective_from follows 0064's rule: retirement is committed at >= 12 months from release.
-- The overview page says both retire "not sooner than December 21, 2027", so the rows start
-- 2026-12-21 (the release day).
--
-- Reference table only — no user, session or stats row is touched beyond the stale flag in
-- step 3, no DDL runs here.
--
-- Online installations may already hold a row for these ids, written by the daily Anthropic
-- fetch (source 'anthropic', effective_from = the fetch day) or by an admin (manual price or
-- override). Rules this file follows so it never fights them (same as 0092 / 0109):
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
  ('claude-opus-5-6',   4.000000, 20.000000, 0.200000, 5.000000,
   5.000000, 8.000000, 0.010000, 2.700, 1000000, 'USD', DATE '2026-12-21', 'anthropic',
   NULL),
  ('claude-sonnet-5-6', 2.000000, 10.000000, 0.100000, 2.500000,
   2.500000, 4.000000, 0.010000, 2.700, 1000000, 'USD', DATE '2026-12-21', 'anthropic',
   NULL)
ON CONFLICT (model_id, effective_from) DO NOTHING;

-- 2) Fill the estimation-only columns on rows the daily fetch wrote before this migration ran.
UPDATE model_pricing
SET chars_per_token = COALESCE(chars_per_token, 2.700),
    context_length  = COALESCE(context_length, 1000000)
WHERE model_id IN ('claude-opus-5-6', 'claude-sonnet-5-6')
  AND (chars_per_token IS NULL OR context_length IS NULL);

-- 3) Re-price the stored session costs these rows now cover (same predicate as
--    markModelSessionsStale() in server/src/model-pricing/session-cost-invalidation.ts; see
--    0109 step 3). Targeted — only sessions on these two models; the recompute itself is done
--    by the SessionCostRecomputeService sweeper in batches after start, not here.
UPDATE session_costs sc
   SET stale = true
  FROM (VALUES ('claude-opus-5-6',   DATE '2026-12-21'),
               ('claude-sonnet-5-6', DATE '2026-12-21')) AS n(model_id, effective_from)
 WHERE sc.model_id = n.model_id
   AND sc.price_date >= n.effective_from
   AND NOT sc.stale
   AND NOT EXISTS (
     SELECT 1 FROM model_pricing mp
      WHERE mp.model_id = n.model_id
        AND mp.effective_from > n.effective_from
        AND mp.effective_from <= sc.price_date
   );
