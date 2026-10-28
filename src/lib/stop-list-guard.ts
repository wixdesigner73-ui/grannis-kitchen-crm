// The two maintenance scripts that wipe customers (prisma/import-real-data.ts, prisma/seed-dummy-data.ts) must never
// delete a customer who has Stop list history: that history is a record of who asked not to be contacted. The database
// refuses such a delete anyway (a foreign key); this check runs BEFORE anything is deleted so the script stops with a
// plain message instead of failing half way with a database error.

export type StopListCounter = { stopListEntry: { count: (args?: { where?: { customer?: { source: "SEED" } } }) => Promise<number> } };

export async function assertNoStopListHistory(db: StopListCounter, scope: "all" | "seed"): Promise<void> {
  const count = await db.stopListEntry.count(scope === "seed" ? { where: { customer: { source: "SEED" } } } : undefined);
  if (count > 0) {
    throw new Error(
      `Stopped before deleting anything: ${count} Stop list entr${count === 1 ? "y belongs" : "ies belong"} to ${scope === "seed" ? "sample" : "these"} customers. ` +
        "Customers with Stop list history are never deleted. Nothing was changed."
    );
  }
}
