# Ship the new UI at `/next/` beside the current one

Decided 2026-12-27. The current UI stays at `/` as the fallback for daily use. The new UI is built on branch `ui-rework` and deployed to `/next/`, so both can be compared on the real machine. The cost: cache isolation between the two (same origin) and merging fixes from `main` into `ui-rework`.

Feature parity is required before promotion, with no new features during the rework.
