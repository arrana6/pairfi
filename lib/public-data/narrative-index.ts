/** A weighted return needs every operand and a positive measured denominator. */
export function narrativeIndex(markets: { change24h: number | null; liquidityUsd: string | null }[]): number | null {
  if (!markets.length || markets.some(m => m.change24h == null || m.liquidityUsd == null || !Number.isFinite(m.change24h) || !Number.isFinite(Number(m.liquidityUsd)) || Number(m.liquidityUsd) < 0)) return null;
  const liquidity = markets.reduce((sum, m) => sum + Number(m.liquidityUsd), 0);
  if (liquidity <= 0) return null;
  return markets.reduce((sum, m) => sum + m.change24h! * Number(m.liquidityUsd) / liquidity, 0);
}
