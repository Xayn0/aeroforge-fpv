/** Ground height for each environment. Same heightmap as backend/app/environments_data.py. */

export function alpineTerrainY(x: number, z: number): number {
  const raw = Math.max(
    0.0,
    12.0 * Math.exp(-(((z + 55.0) / 35.0) ** 2)) +
      4.5 * Math.sin(x * 0.035) * Math.cos(z * 0.025) +
      2.2 * Math.cos(x * 0.08 + z * 0.05) +
      18.0 * Math.exp(-(((x - 42.0) / 24.0) ** 2) - ((z + 40.0) / 28.0) ** 2),
  );
  const padDist = Math.hypot(x, z - 45.0);
  if (padDist < 8.0) {
    const blend = Math.max(0.0, Math.min(1.0, (padDist - 4.0) / 4.0));
    return 2.0 * (1.0 - blend) + raw * blend;
  }
  return raw;
}

export function groundHeightAt(envId: string, x: number, z: number): number {
  return envId === 'alpine_ridge' ? alpineTerrainY(x, z) : 0.0;
}
