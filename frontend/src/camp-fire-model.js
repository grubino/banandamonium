/** Pure animation helpers for campfires (kept free of 3D imports for tests). */

export function campFireFlicker(time, phase = 0) {
  return 0.5 +
    0.26 * Math.sin(time * 8.7 + phase) +
    0.16 * Math.sin(time * 14.3 + phase * 1.9) +
    0.08 * Math.sin(time * 22.1 + phase * 0.7);
}

export function campFireFlamePose(time, phase = 0, speed = 1) {
  const sway = Math.sin(time * 9.4 * speed + phase);
  const flare = Math.sin(time * 13.1 * speed + phase * 2.2);
  const drift = Math.cos(time * 7.3 * speed + phase);
  return {
    heightFactor: 0.88 + 0.20 * (0.5 + 0.5 * sway) + 0.06 * flare,
    widthFactor: 0.92 + 0.09 * flare,
    sway,
    drift
  };
}

export function campFireEmberState(time, phase = 0, speed = 0.3) {
  const progress = ((time * speed + phase) % 1 + 1) % 1;
  return {
    progress,
    y: 0.26 + progress * 0.86,
    spread: 0.10 + progress * 0.26,
    size: 0.032 * (1 - progress * 0.55),
    visible: progress < 0.92
  };
}
