-- M1b (1 of 3): the four-role model (docs/PLAN.md, T4a).
-- ADDITIVE ONLY: one new enum value. No row is read or changed. Existing ADMIN
-- accounts stay ADMIN; the code treats ADMIN as OWNER (src/lib/permissions.ts).
-- One value per migration so no migration adds several values at once (Prisma's
-- advice for older PostgreSQL versions).

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'OWNER';
