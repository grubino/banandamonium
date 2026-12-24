export const SPIRAL_TURNS = 5;
export const SPIRAL_END = SPIRAL_TURNS + 0.35;
/** Path-distance between consecutive banana-card spaces. */
export const BANANA_SPACE_SPACING = 6;
const OUTER_SIDE_LENGTH = 4;

/**
 * Builds the spiral-mountain layout: layers 0-4 each occupy one full turn of
 * the spiral (outer to inner); layer 5 is the summit at the centre.
 */
export function createSpiralGeometry({ layers, width, height, spriteHeight, samples = 1200 }) {
  const cx = width / 2;
  const cy = height / 2;
  const minDimension = Math.min(width, height);
  const margin = Math.max(88, spriteHeight * 2.2);
  const outerRadius = Math.max(120, minDimension / 2 - margin);
  const innerRadius = Math.max(spriteHeight * 0.8, 26);
  const startAngle = Math.PI / 2; // the trail begins at the bottom of the mountain
  const spiralEnd = SPIRAL_END;

  const radiusAt = t => {
    if (t <= SPIRAL_TURNS) {
      return outerRadius - (outerRadius - innerRadius) * (t / SPIRAL_TURNS);
    }
    const overshoot = Math.min(1, (t - SPIRAL_TURNS) / (spiralEnd - SPIRAL_TURNS));
    return innerRadius * (1 - overshoot);
  };
  const pointAt = t => {
    const radius = radiusAt(t);
    const angle = startAngle + 2 * Math.PI * t;
    return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
  };

  const spiralPoints = [];
  for (let i = 0; i <= samples; i++) {
    spiralPoints.push(pointAt((i / samples) * spiralEnd));
  }

  const placePositions = layers.map((places, layerIndex) => {
    if (layerIndex === SPIRAL_TURNS) return [{ x: cx, y: cy }];
    return places.map((_, index) => pointAt(layerIndex + index / places.length));
  });

  return {
    cx,
    cy,
    outerRadius,
    innerRadius,
    startAngle,
    spiralEnd,
    radiusAt,
    pointAt,
    spiralPoints,
    placePositions
  };
}

export function placeParameter(layer, index, layers) {
  if (layer >= SPIRAL_TURNS) return SPIRAL_END;
  return layer + index / layers[layer].length;
}

export function placePoint(layer, index, layers, geometry) {
  if (layer >= SPIRAL_TURNS) return { x: geometry.cx, y: geometry.cy };
  return geometry.placePositions[layer][index];
}

/** Place index where `color`'s camp enters the outermost layer. */
export function entranceIndex(color, layers, playerCount) {
  return color * (layers[0].length / playerCount);
}

/**
 * Destination of a one-space step along the single spiral line (mirrors
 * Board.nextIndex): next place in the layer, or the first place of the next
 * layer at the shared seam; the last place of layer 4 leads to the summit.
 */
export function nextSpace(layer, index, layers) {
  if (layer >= SPIRAL_TURNS) return null;
  if (index + 1 < layers[layer].length) {
    return { layer, index: index + 1 };
  }
  return { layer: layer + 1, index: 0 };
}

/** Logical path (place-centre points) a piece follows for a one-space step. */
/** Total number of places on the linear spiral path, including the summit. */
export function pathLength(layers) {
  return (layers || []).reduce((sum, layer) => sum + layer.length, 0);
}

/** Linear path index for a layer/place (mirrors LayerGenerator.pathIndex). */
export function pathIndex(layer, index, layers) {
  let prefix = 0;
  for (let i = 0; i < layer; i++) prefix += layers[i].length;
  return prefix + index;
}

/** Inverse of pathIndex; returns `{ layer, index }` or null. */
export function placeAtPathIndex(position, layers) {
  if (!layers || position < 0) return null;
  let remaining = position;
  for (let layer = 0; layer < layers.length; layer++) {
    if (remaining < layers[layer].length) return { layer, index: remaining };
    remaining -= layers[layer].length;
  }
  return null;
}

/**
 * Banana-card spaces: the first is one path step after the furthest-ahead
 * starting entrance (playerCount - 1's outer-layer entrance), then one every
 * BANANA_SPACE_SPACING path spaces, stopping before the summit. Mirrors
 * LayerGenerator.bananaCardSpaces on the server.
 */
export function bananaCardSpaces(layers, playerCount) {
  if (!layers || layers.length === 0 || !layers[0] || layers[0].length === 0) return [];
  const count = playerCount !== undefined
    ? playerCount
    : layers[0].length / OUTER_SIDE_LENGTH;
  if (!Number.isInteger(count) || count <= 0) return [];
  const total = pathLength(layers);
  if (total <= 1) return [];
  const first = OUTER_SIDE_LENGTH * (count - 1) + 1;
  const spaces = [];
  for (let index = first; index < total - 1; index += BANANA_SPACE_SPACING) {
    const place = placeAtPathIndex(index, layers);
    if (place) spaces.push(place);
  }
  return spaces;
}

export function bananaSpaceKey(layer, index) {
  return `${layer}:${index}`;
}

export function transitionPath(fromLayer, fromIndex, toLayer, toIndex, layers, geometry, samples = 24) {
  const tFrom = placeParameter(fromLayer, fromIndex, layers);
  const tTo = placeParameter(toLayer, toIndex, layers);
  const points = [];
  for (let i = 0; i <= samples; i++) {
    points.push(geometry.pointAt(tFrom + (tTo - tFrom) * (i / samples)));
  }
  return { points };
}

/**
 * Per-waypoint targets for a path move. `centerPoints` are sampled along the
 * trail and include the destination centre; `target` may be offset to a stack
 * slot around the pad. Intermediate steps have target === centerTarget, so
 * they stay on the centreline, while a final stack-slot offset is blended in
 * gradually over the last `blendCount` waypoints instead of causing a sharp
 * last-moment swerve toward the platform.
 */
export function buildMoveWaypoints(centerPoints, target, centerTarget, blendCount = 5) {
  const offsetX = target.x - centerTarget.x;
  const offsetY = target.y - centerTarget.y;
  const offsetZ = target.z - centerTarget.z;
  const count = Math.min(blendCount, centerPoints.length);
  const waypoints = centerPoints.map((point, i) => {
    const remaining = centerPoints.length - 1 - i;
    if (remaining >= count) return { x: point.x, y: point.y, z: point.z };
    const frac = (count - remaining) / count;
    return {
      x: point.x + offsetX * frac,
      y: point.y + offsetY * frac,
      z: point.z + offsetZ * frac
    };
  });
  if (waypoints.length > 0) {
    waypoints[waypoints.length - 1] = { x: target.x, y: target.y, z: target.z };
  }
  return waypoints;
}

/**
 * Waypoints for direct card transitions. Slides (`Updraft` / `Banana Peel`)
 * go straight from source to target (directly up or down the cone), while
 * swaps hop over `clearance` in one arc instead of following the spiral.
 */
export function directMotionWaypoints(from, target, style, clearance = 0, arcHeight = 0.75) {
  const start = { x: from.x, y: from.y, z: from.z };
  const end = { x: target.x, y: target.y, z: target.z };
  if (style !== 'swap') return [start, end];
  const midX = (from.x + target.x) / 2;
  const midZ = (from.z + target.z) / 2;
  return [
    start,
    {
      x: midX,
      y: Math.max(from.y, target.y, clearance) + arcHeight,
      z: midZ
    },
    end
  ];
}
