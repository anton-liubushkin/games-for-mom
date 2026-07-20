const EPSILON = 1e-9;

function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function normalizedFacing(ux, uy) {
  const length = Math.hypot(ux, uy);
  if (length <= EPSILON) return { ux: 1, uy: 0 };
  return { ux: ux / length, uy: uy / length };
}

function pointToSegmentDistanceSquared(px, py, ox, oy, ex, ey) {
  const dx = ex - ox;
  const dy = ey - oy;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= EPSILON) {
    const oxp = px - ox;
    const oyp = py - oy;
    return oxp * oxp + oyp * oyp;
  }
  const projection = Math.max(
    0,
    Math.min(1, ((px - ox) * dx + (py - oy) * dy) / lengthSquared),
  );
  const closestX = ox + dx * projection;
  const closestY = oy + dy * projection;
  const pxToClosest = px - closestX;
  const pyToClosest = py - closestY;
  return pxToClosest * pxToClosest + pyToClosest * pyToClosest;
}

export function facingFromTo(ox, oy, tx, ty) {
  const dx = Number(tx) - Number(ox);
  const dy = Number(ty) - Number(oy);
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len <= EPSILON) {
    return { ux: 0, uy: 0, len: 0 };
  }
  return { ux: dx / len, uy: dy / len, len };
}

export function pointInShape(px, py, desc) {
  const ox = Number(desc?.ox) || 0;
  const oy = Number(desc?.oy) || 0;
  const dx = Number(px) - ox;
  const dy = Number(py) - oy;

  if (desc?.kind === "circle") {
    const radius = nonNegative(desc.radius);
    return dx * dx + dy * dy <= radius * radius + EPSILON;
  }

  const { ux, uy } = normalizedFacing(Number(desc?.ux), Number(desc?.uy));
  const range = nonNegative(desc?.range);

  if (desc?.kind === "cone") {
    const forward = dx * ux + dy * uy;
    if (forward < -EPSILON || forward > range + EPSILON) return false;

    const pointDistance = Math.hypot(dx, dy);
    if (pointDistance <= EPSILON) return true;
    const halfAngle = Math.max(0, Math.min(Math.PI, Number(desc.halfAngle) || 0));
    return forward / pointDistance >= Math.cos(halfAngle) - EPSILON;
  }

  if (desc?.kind === "capsule") {
    const halfWidth = nonNegative(desc.halfWidth);
    const ex = ox + ux * range;
    const ey = oy + uy * range;
    return (
      pointToSegmentDistanceSquared(px, py, ox, oy, ex, ey) <=
      halfWidth * halfWidth + EPSILON
    );
  }

  if (desc?.kind === "expanding_cone") {
    const forward = dx * ux + dy * uy;
    if (forward < -EPSILON || forward > range + EPSILON) return false;
    const startHalfWidth = nonNegative(desc.startHalfWidth);
    const endHalfWidth = nonNegative(desc.endHalfWidth);
    const halfWidth =
      range <= EPSILON
        ? Math.max(startHalfWidth, endHalfWidth)
        : startHalfWidth + (endHalfWidth - startHalfWidth) * (forward / range);
    const lateral = Math.abs(dx * -uy + dy * ux);
    return lateral <= halfWidth + EPSILON;
  }

  return false;
}

export function shapeSearchRadius(desc) {
  const range = nonNegative(desc?.range);

  if (desc?.kind === "circle") return nonNegative(desc.radius);
  if (desc?.kind === "capsule") return range + nonNegative(desc.halfWidth);
  if (desc?.kind === "expanding_cone") {
    return Math.max(
      nonNegative(desc.startHalfWidth),
      Math.hypot(range, nonNegative(desc.endHalfWidth)),
    );
  }
  if (desc?.kind === "cone") {
    const halfAngle = Math.max(0, Math.min(Math.PI, Number(desc.halfAngle) || 0));
    const cosine = Math.cos(halfAngle);
    return cosine > EPSILON ? range / cosine : Number.POSITIVE_INFINITY;
  }
  return 0;
}
