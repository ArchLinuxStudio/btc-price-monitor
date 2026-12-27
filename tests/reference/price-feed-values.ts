export function finiteNumber(value: unknown): number | null {
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

export function positivePrice(value: unknown): number | null {
  const result = finiteNumber(value);
  return result !== null && result > 0 ? result : null;
}

export function timestamp(value: unknown, fallback: number): number {
  const parsed = value ? Date.parse(value as string) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function hasOwn(object: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}
