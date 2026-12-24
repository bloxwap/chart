/**
 * Toolbar catalog: every built-in drawing tool grouped the way trading
 * terminals present them (group → section → tool). Hosts render their
 * drawing toolbar and flyout submenus from this data.
 *
 * @module
 */

/** One tool entry: the registry name plus a human label. */
export interface ToolEntry {
  /** Drawing registry name, passed to `chart.addDrawing({ name })`. */
  readonly name: string;
  readonly label: string;
}

/** A titled run of tools inside a group's submenu. */
export interface ToolSection {
  readonly title: string;
  readonly tools: readonly ToolEntry[];
}

/** One toolbar button and its flyout submenu. */
export interface ToolGroup {
  readonly id: string;
  readonly label: string;
  readonly sections: readonly ToolSection[];
}

const t = (name: string, label: string): ToolEntry => ({ name, label });
const s = (title: string, pairs: readonly (readonly [string, string])[]): ToolSection => ({
  title,
  tools: pairs.map(([name, label]) => t(name, label)),
});
const g = (id: string, label: string, sections: readonly ToolSection[]): ToolGroup => ({ id, label, sections });

/** All drawing tool groups, in toolbar order. */
export const TOOL_GROUPS: readonly ToolGroup[] = [
  /*#__PURE__*/ g('lines', 'Trend line tools', [
    /*#__PURE__*/ s('Lines', [
      ['trendline', 'Trend line'], ['ray', 'Ray'], ['info-line', 'Info line'],
      ['extended-line', 'Extended line'], ['trend-angle', 'Trend angle'], ['hline', 'Horizontal line'],
      ['horizontal-ray', 'Horizontal ray'], ['vertical-line', 'Vertical line'], ['cross-line', 'Cross line'],
    ]),
    /*#__PURE__*/ s('Channels', [
      ['parallel-channel', 'Parallel channel'], ['regression-trend', 'Regression trend'],
      ['flat-top-bottom', 'Flat top/bottom'], ['disjoint-channel', 'Disjoint channel'],
    ]),
    /*#__PURE__*/ s('Pitchforks', [
      ['pitchfork', 'Pitchfork'], ['schiff-pitchfork', 'Schiff pitchfork'],
      ['modified-schiff-pitchfork', 'Modified Schiff pitchfork'], ['inside-pitchfork', 'Inside pitchfork'],
    ]),
  ]),
  /*#__PURE__*/ g('fib', 'Gann and Fibonacci tools', [
    /*#__PURE__*/ s('Fibonacci', [
      ['fib', 'Fib retracement'], ['fib-extension', 'Trend-based fib extension'], ['fib-channel', 'Fib channel'],
      ['fib-time-zone', 'Fib time zone'], ['fib-speed-fan', 'Fib speed resistance fan'], ['fib-time', 'Trend-based fib time'],
      ['fib-circles', 'Fib circles'], ['fib-spiral', 'Fib spiral'], ['fib-speed-arcs', 'Fib speed resistance arcs'],
      ['fib-wedge', 'Fib wedge'], ['pitchfan', 'Pitchfan'],
    ]),
    /*#__PURE__*/ s('Gann', [
      ['gann-box', 'Gann box'], ['gann-square-fixed', 'Gann square fixed'],
      ['gann-square', 'Gann square'], ['gann-fan', 'Gann fan'],
    ]),
  ]),
  /*#__PURE__*/ g('patterns', 'Patterns', [
    /*#__PURE__*/ s('Chart patterns', [
      ['xabcd', 'XABCD pattern'], ['cypher', 'Cypher pattern'], ['head-shoulders', 'Head and shoulders'],
      ['abcd', 'ABCD pattern'], ['triangle-pattern', 'Triangle pattern'], ['three-drives', 'Three drives pattern'],
    ]),
    /*#__PURE__*/ s('Elliott waves', [
      ['elliott-impulse', 'Elliott impulse wave (12345)'], ['elliott-correction', 'Elliott correction wave (ABC)'],
      ['elliott-triangle', 'Elliott triangle wave (ABCDE)'], ['elliott-double-combo', 'Elliott double combo wave (WXY)'],
      ['elliott-triple-combo', 'Elliott triple combo wave (WXYXZ)'],
    ]),
    /*#__PURE__*/ s('Cycles', [['cyclic-lines', 'Cyclic lines'], ['time-cycles', 'Time cycles'], ['sine-line', 'Sine line']]),
  ]),
  /*#__PURE__*/ g('forecasting', 'Forecasting and measurement tools', [
    /*#__PURE__*/ s('Projection', [
      ['long-position', 'Long position'], ['short-position', 'Short position'], ['forecast', 'Forecast'],
      ['bars-pattern', 'Bars pattern'], ['ghost-feed', 'Ghost feed'], ['projection', 'Projection'],
    ]),
    /*#__PURE__*/ s('Volume-based', [['anchored-vwap', 'Anchored VWAP'], ['volume-profile', 'Fixed range volume profile']]),
    /*#__PURE__*/ s('Measurer', [['price-range', 'Price range'], ['date-range', 'Date range'], ['date-price-range', 'Date and price range']]),
  ]),
  /*#__PURE__*/ g('shapes', 'Geometric shapes', [
    /*#__PURE__*/ s('Brushes', [['brush', 'Brush'], ['highlighter', 'Highlighter']]),
    /*#__PURE__*/ s('Arrows', [
      ['arrow-marker', 'Arrow marker'], ['arrow', 'Arrow'],
      ['arrow-up', 'Arrow mark up'], ['arrow-down', 'Arrow mark down'],
    ]),
    /*#__PURE__*/ s('Shapes', [
      ['rect', 'Rectangle'], ['rotated-rect', 'Rotated rectangle'], ['path', 'Path'],
      ['circle', 'Circle'], ['ellipse', 'Ellipse'], ['polyline', 'Polyline'],
      ['triangle', 'Triangle'], ['arc', 'Arc'], ['curve', 'Curve'], ['double-curve', 'Double curve'],
    ]),
  ]),
  /*#__PURE__*/ g('annotation', 'Annotation tools', [
    /*#__PURE__*/ s('Text and notes', [
      ['text', 'Text'], ['anchored-text', 'Anchored text'], ['note', 'Note'],
      ['anchored-note', 'Anchored note'], ['price-note', 'Price note'], ['pin', 'Pin'],
      ['table', 'Table'], ['callout', 'Callout'], ['comment', 'Comment'],
      ['price-label', 'Price label'], ['signpost', 'Signpost'], ['flag-mark', 'Flag mark'],
    ]),
    /*#__PURE__*/ s('Content', [['image', 'Image']]),
  ]),
  /*#__PURE__*/ g('icons', 'Icons', [/*#__PURE__*/ s('Icons', [['emoji', 'Emoji'], ['sticker', 'Sticker'], ['icon', 'Icon']])]),
];

/** Pointer modes offered by the cursor group (the crosshair `mode` values plus the eraser). */
export const CURSOR_MODES: readonly ToolEntry[] = [
  { name: 'cross', label: 'Cross' },
  { name: 'dot', label: 'Dot' },
  { name: 'arrow', label: 'Arrow' },
  { name: 'demonstration', label: 'Demonstration' },
  { name: 'eraser', label: 'Eraser' },
];

let toolByName: Map<string, ToolEntry> | null = null;

/** Looks up a tool entry by registry name. */
export function findTool(name: string): ToolEntry | undefined {
  if (toolByName === null) {
    toolByName = new Map();
    for (const grp of TOOL_GROUPS) {
      for (const sec of grp.sections) {
        for (const tool of sec.tools) toolByName.set(tool.name, tool);
      }
    }
  }
  return toolByName.get(name);
}
