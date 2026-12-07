/* ============================================================
   inventory-merge.js — when may two inventory lines be merged?
   ------------------------------------------------------------
   Pure functions (no DOM, no store) so they can be unit-tested
   (tests/inventory-merge.test.mjs).

   Rules for merging `item` into another line at `location`:
   - the item has a real asset tag (untagged lines never merge:
     two blank tags are not "the same kit")
   - the target is a different line, signed in, same tag, same
     location and same condition
   - neither line has an open fault: faults point at a line's id,
     so merging would delete the id and silently drop the fault
     link (and the red flag on the kit)
   ============================================================ */
RMTP.invMerge = (function () {
  function normTag(tag) { return String(tag == null ? '' : tag).trim(); }

  function openFaultItemIds(maintenance) {
    const ids = new Set();
    (maintenance || []).forEach((f) => {
      if (f && f.itemId && f.status !== 'Resolved') ids.add(f.itemId);
    });
    return ids;
  }

  function findMergeTarget(inventory, item, location, openFaultIds) {
    if (!item) return null;
    const tag = normTag(item.tag);
    if (!tag) return null;
    const faults = openFaultIds || new Set();
    if (faults.has(item.id)) return null;
    return (inventory || []).find((x) =>
      x && x.id !== item.id &&
      x.status === 'in' &&
      normTag(x.tag) === tag &&
      x.location === location &&
      (x.condition || '') === (item.condition || '') &&
      !faults.has(x.id)
    ) || null;
  }

  return { findMergeTarget, openFaultItemIds };
})();
