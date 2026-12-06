/**
 * Colors, type sizes and spacing for exported files (the PDF and its HTML) only. Written by hand, not
 * generated: `index.ts` is generated from the design system, which has no print values.
 *
 * Source: the export artboards in docs/design/screens (ExportPdfCover, ExportPdfDay, ExportJson), which
 * use these values inline. Pages are A4 at 96 dpi (794 x 1123 px). Orange, the logo gradient, the font
 * stack and the card radius come from the generated tokens (colors.light, sunGradient, fontFamily, radius).
 * See docs/decisions.md, decision 13.
 */
export const printColors = {
  /** Page background. */
  paper: '#FFFFFF',
  /** Body text, headings, and the rule under table headers. */
  ink: '#1D1D1F',
  /** Metadata, header, footer, table header labels. */
  inkMuted: '#5A5A60',
  /** Hairlines: header and footer rules, row dividers, stat card borders. */
  rule: '#C7C7CC',
  /** Code block background on the JSON format sheet. */
  codeBg: '#F5F5F7',
} as const;

/** px. */
export const printType = {
  coverTitle: { size: 44, lineHeight: 52, weight: 700, letterSpacing: -0.5 },
  dayTitle: { size: 32, lineHeight: 40, weight: 700 },
  stat: { size: 28, lineHeight: 34, weight: 700 },
  lead: { size: 20, lineHeight: 28 },
  section: { size: 18, lineHeight: 24, weight: 700 },
  body: { size: 16, lineHeight: 26 },
  small: { size: 14, lineHeight: 20, weight: 500 },
  label: { size: 12, lineHeight: 16, weight: 600 },
} as const;

/** px. */
export const printSpace = {
  page: { width: 794, height: 1123, top: 64, side: 72, bottom: 56 },
  /** Between the header or footer text and its rule. */
  rule: 12,
  cover: { top: 64, gap: 32, titleTop: 12, headingGap: 10 },
  day: { top: 40, gap: 28, headingGap: 6 },
  mainBottom: 32,
  brandGap: 6,
  footerGap: 24,
  stat: { gap: 16, padding: 16, valueTop: 4 },
  section: { gap: 8, tableGap: 10 },
  cell: { x: 10, y: 10, headY: 8 },
  textMaxWidth: 600,
  accentBar: { width: 48, height: 4 },
  sectionMark: { width: 4, height: 18 },
  markRadius: 2,
  col: { date: 110, page: 48, from: 80, status: 80 },
} as const;
