/**
 * DEXOMO Layer 1 terminal UI primitives.
 *
 * Presentational only: no data fetching, no page logic, no chain or wallet access. Every primitive carries the
 * `.pf-terminal` token scope on its own root, so it renders correctly anywhere; wrap a page root in
 * <TerminalSurface> for the terminal typography defaults. Tokens and classes live in app/globals.css (Layer 1 section).
 * Usage guide: docs/market-terminal/LAYER1_DESIGN_DIRECTION.md
 */

export { TerminalSurface, type TerminalSurfaceProps } from "./terminal-surface";

export { DataTable, type DataTableColumn, type DataTableProps } from "./data-table";
export {
  columnFlexValue,
  resolveMobileRoles,
  resolvePriority,
  resolveRowHeaderId,
  sanitizeCssLength,
  type ColumnPriority,
  type MobileRole,
} from "./data-table-model";
export { ariaSortFor, nextSort, type ActiveSort, type SortDirection, type SortState } from "./sort";

export { ChangeCell, type ChangeCellProps } from "./change-cell";
export { MetricValue, type MetricSize, type MetricTone, type MetricValueProps } from "./metric-value";
export { StatStrip, type Stat, type StatStripProps } from "./stat-strip";
export { UnavailableValue, type UnavailableValueProps } from "./unavailable-value";
export {
  DEFAULT_UNAVAILABLE_REASON,
  UNAVAILABLE_GLYPH,
  flashDirection,
  formatChange,
  isUnavailable,
  presentNode,
  reasonOrDefault,
  type ChangeDirection,
  type FormattedChange,
} from "./values";

export { FreshnessPill, type FreshnessPillProps } from "./freshness-pill";
export {
  COVERAGE_DETAIL,
  COVERAGE_LABEL,
  FRESHNESS_DETAIL,
  FRESHNESS_LABEL,
  formatAge,
  freshnessFromAge,
  type CoverageNote,
  type FreshnessStatus,
} from "./freshness";

export { PanelHeader, Section, type PanelHeaderProps, type SectionProps } from "./panel";
export {
  EmptyState,
  IndexingState,
  LoadingRows,
  UnavailableState,
  type EmptyStateProps,
  type IndexingStateProps,
  type LoadingRowsProps,
  type UnavailableStateProps,
} from "./states";

export { MarketSourceSwitch, type MarketSourceSwitchProps } from "./market-source-switch";
export {
  MARKET_SOURCES,
  NATIVE_CHAIN_ID,
  NATIVE_HOME_HREF,
  TERMINAL_CHAIN_ID,
  TERMINAL_HOME_HREF,
  activeMarketSource,
  marketSourceFor,
  marketSourceOption,
  type MarketSource,
  type MarketSourceOption,
} from "./market-source";

export { PairGlyph, TokenIcon, type PairGlyphProps, type TokenIconProps } from "./pair-glyph";
