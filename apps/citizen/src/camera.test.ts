import { describe, expect, it } from 'vitest';
import { frameOf } from './camera.js';

describe('cadre de visée', () => {
  it.each([
    [1920, 1080],
    [1280, 720],
    [640, 480],
    [1080, 1920],
  ])('reste dans l’image %i × %i, centré, aux proportions d’une carte', (width, height) => {
    const frame = frameOf(width, height);
    expect(frame.width).toBeLessThanOrEqual(0.95);
    expect(frame.height).toBeLessThanOrEqual(0.87);
    expect(frame.left * 2 + frame.width).toBeCloseTo(1);
    expect(frame.top * 2 + frame.height).toBeCloseTo(1);
    expect((frame.width * width) / (frame.height * height)).toBeCloseTo(1.5);
  });
});
