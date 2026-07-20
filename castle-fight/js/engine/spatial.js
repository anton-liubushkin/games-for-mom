function bucketKey(x, y, cellSize) {
  return `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`;
}

export function createUnitSpatialIndex(units, requestedCellSize = 128) {
  const cellSize = Math.max(16, Number(requestedCellSize) || 128);
  const buckets = new Map();
  const byId = new Map();
  const bucketById = new Map();
  let lastQueryStats = { visitedBuckets: 0, scannedUnits: 0 };

  for (const unit of units ?? []) {
    if (!unit || unit.hp <= 0) continue;
    byId.set(unit.id, unit);
    const key = bucketKey(unit.x, unit.y, cellSize);
    bucketById.set(unit.id, key);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(unit);
    else buckets.set(key, [unit]);
  }

  return {
    byId,
    sourceLength: units?.length ?? 0,
    update(unit) {
      if (!unit) return;
      const oldKey = bucketById.get(unit.id);
      if (unit.hp <= 0) {
        if (oldKey) {
          const bucket = buckets.get(oldKey);
          const index = bucket?.indexOf(unit) ?? -1;
          if (index >= 0) bucket.splice(index, 1);
          if (bucket?.length === 0) buckets.delete(oldKey);
        }
        bucketById.delete(unit.id);
        byId.delete(unit.id);
        return;
      }

      const newKey = bucketKey(unit.x, unit.y, cellSize);
      byId.set(unit.id, unit);
      if (oldKey === newKey) return;
      if (oldKey) {
        const oldBucket = buckets.get(oldKey);
        const index = oldBucket?.indexOf(unit) ?? -1;
        if (index >= 0) oldBucket.splice(index, 1);
        if (oldBucket?.length === 0) buckets.delete(oldKey);
      }
      const newBucket = buckets.get(newKey);
      if (newBucket) newBucket.push(unit);
      else buckets.set(newKey, [unit]);
      bucketById.set(unit.id, newKey);
    },
    queryRadius(x, y, radius) {
      const safeRadius = Math.max(0, Number(radius) || 0);
      const minCol = Math.floor((x - safeRadius) / cellSize);
      const maxCol = Math.floor((x + safeRadius) / cellSize);
      const minRow = Math.floor((y - safeRadius) / cellSize);
      const maxRow = Math.floor((y + safeRadius) / cellSize);
      const radiusSquared = safeRadius * safeRadius;
      const result = [];
      let visitedBuckets = 0;
      let scannedUnits = 0;

      for (let row = minRow; row <= maxRow; row += 1) {
        for (let col = minCol; col <= maxCol; col += 1) {
          visitedBuckets += 1;
          const bucket = buckets.get(`${col},${row}`) ?? [];
          scannedUnits += bucket.length;
          for (const unit of bucket) {
            const dx = unit.x - x;
            const dy = unit.y - y;
            if (dx * dx + dy * dy <= radiusSquared) result.push(unit);
          }
        }
      }
      lastQueryStats = { visitedBuckets, scannedUnits };
      return result;
    },
    getLastQueryStats() {
      return { ...lastQueryStats };
    },
  };
}
