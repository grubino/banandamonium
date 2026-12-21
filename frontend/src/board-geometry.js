export const SPIRAL_TURNS = 5;
export const SPIRAL_END = SPIRAL_TURNS + 0.35;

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
export function transitionPath(fromLayer, fromIndex, toLayer, toIndex, layers, geometry, samples = 16) {
  const tFrom = placeParameter(fromLayer, fromIndex, layers);
  const tTo = placeParameter(toLayer, toIndex, layers);
  const points = [];
  for (let i = 0; i <= samples; i++) {
    points.push(geometry.pointAt(tFrom + (tTo - tFrom) * (i / samples)));
  }
  return { points };
}
