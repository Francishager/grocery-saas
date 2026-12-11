import test from "node:test";
import assert from "node:assert/strict";
import { buildStaffDirectoryWhere, isCrossBusinessOwner } from "../src/utils/staffDirectory.js";

test("staff directory includes only staff in the selected business and its owner", () => {
  const where = buildStaffDirectoryWhere("tenant-b", ["trashed-user"], ["manager", "attendant", "owner"]);

  assert.deepEqual(where.id, { notIn: ["trashed-user"] });
  assert.deepEqual(where.OR, [
    { tenantId: "tenant-b", role: { in: ["manager", "attendant", "owner"] } },
    { role: "owner", ownedTenants: { some: { id: "tenant-b" } } },
    { role: "owner", tenantMemberships: { some: { tenantId: "tenant-b", isActive: true, role: "owner" } } },
  ]);
});

test("cross-business owners are distinguishable from tenant-local staff", () => {
  assert.equal(isCrossBusinessOwner({ role: "owner", tenantId: "tenant-a" }, "tenant-b"), true);
  assert.equal(isCrossBusinessOwner({ role: "owner", tenantId: "tenant-b" }, "tenant-b"), false);
  assert.equal(isCrossBusinessOwner({ role: "manager", tenantId: "tenant-a" }, "tenant-b"), false);
});
