# Safety note for migration 20261020180000_phone_e164 (M3)

Why this migration contains `UPDATE` and `INSERT` (flagged by the migration-safety scan, docs/PLAN.md section 3.6):

- The `UPDATE ... SET "phoneE164", "phoneStatus", "phoneIssue"` statements write ONLY the three NEW columns of `Customer`. The existing `phone` column and every other existing column are read, never written.
- The first `UPDATE` fills the new columns from `phone` (valid mobile -> E.164; anything else -> `INVALID` with a reason and no E.164).
- The `INSERT INTO "PhoneConflict"` writes into a NEW table: customers whose normalised number collided with an older customer's. The second `UPDATE` clears only the new `phoneE164` of those later customers and marks them `INVALID` (new columns again). No customer is merged, changed or removed.
- No `DROP`, `DELETE`, `TRUNCATE`, `RENAME`, type change or `SET NOT NULL` is used. The new `phoneStatus` column has a default, so the previous release keeps working on the new schema.

Approved by the plan owner as part of T2 ("migration M3 additive with approval note").
Rehearsal on the local dev database (row counts and the existing columns unchanged) is recorded in the T2 commit message.
