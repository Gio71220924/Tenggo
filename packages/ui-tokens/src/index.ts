/**
 * Tenggo design tokens. Generated from the Tenggo design system (tokens.json).
 * Do not edit by hand: change the design system, then regenerate.
 * Numbers are px on web and points on iOS.
 */

export const colors = {
  dark: {
    /** Page background behind grouped cards. Dark is the primary theme. */
    bg: '#000000',
    /** Cards, grouped lists, form groups, the web sidebar. */
    surface: '#1C1C1E',
    /** Sheets, menus, dialogs and toasts that sit above surface. */
    surfaceRaised: '#2C2C2E',
    /** Text fields, chips, secondary buttons, icon tiles, segmented control track. */
    fill: 'rgba(118,118,128,0.24)',
    /** Primary text and icons on bg, surface and surface-raised. */
    ink: '#FFFFFF',
    /** Secondary text: subtitles, group headers, footnotes, metadata. Passes 4.5:1 on bg and surface. */
    inkMuted: 'rgba(235,235,245,0.6)',
    /** Chevrons and decorative glyphs only, never text. */
    inkFaint: 'rgba(235,235,245,0.45)',
    /** Hairline dividers between rows (0.5px) and card outlines. */
    separator: 'rgba(84,84,88,0.6)',
    /** Tenggo orange. Primary buttons, selected chips, logged-day dots, progress. Fills only in light theme. */
    accent: '#FF9230',
    /** Orange used as text or a text link. Light theme uses the darker value to pass 4.5:1 on bg and surface. */
    accentInk: '#FF9230',
    /** Top stop of the sun gradient in the logo and the sliced-sun graphic. Never for text or UI fills. */
    sunTop: '#FFB340',
    /** Bottom stop of the sun gradient (top to bottom: sun-top to sun-bottom). Logo and sliced-sun graphic only. */
    sunBottom: '#FF5A36',
    /** Text and icons on an accent fill (9:1 in both themes). */
    onAccent: '#000000',
    /** Switch on-state, done badges with a black check. */
    success: '#30D158',
    /** Success as text or a standalone icon. */
    successInk: '#30D158',
    /** Destructive actions: Delete Entry, Remove, Delete All Data. */
    danger: '#FF4245',
    /** Error messages and error rings on fields. */
    dangerInk: '#FF6961',
    /** Liquid Glass controls on iPhone: tab bar, round toolbar buttons. Always with a 20px backdrop blur. */
    glass: 'rgba(44,44,48,0.6)',
    /** 0.5px border on glass controls. */
    glassEdge: 'rgba(255,255,255,0.16)',
    /** Dim layer behind sheets and dialogs. */
    scrim: 'rgba(0,0,0,0.42)',
  },
  light: {
    /** Page background behind grouped cards. Dark is the primary theme. */
    bg: '#F2F2F7',
    /** Cards, grouped lists, form groups, the web sidebar. */
    surface: '#FFFFFF',
    /** Sheets, menus, dialogs and toasts that sit above surface. */
    surfaceRaised: '#FFFFFF',
    /** Text fields, chips, secondary buttons, icon tiles, segmented control track. */
    fill: 'rgba(118,118,128,0.12)',
    /** Primary text and icons on bg, surface and surface-raised. */
    ink: '#000000',
    /** Secondary text: subtitles, group headers, footnotes, metadata. Passes 4.5:1 on bg and surface. */
    inkMuted: 'rgba(60,60,67,0.75)',
    /** Chevrons and decorative glyphs only, never text. */
    inkFaint: 'rgba(60,60,67,0.5)',
    /** Hairline dividers between rows (0.5px) and card outlines. */
    separator: 'rgba(60,60,67,0.29)',
    /** Tenggo orange. Primary buttons, selected chips, logged-day dots, progress. Fills only in light theme. */
    accent: '#FF8D28',
    /** Orange used as text or a text link. Light theme uses the darker value to pass 4.5:1 on bg and surface. */
    accentInk: '#A55C1A',
    /** Top stop of the sun gradient in the logo and the sliced-sun graphic. Never for text or UI fills. */
    sunTop: '#FFB340',
    /** Bottom stop of the sun gradient (top to bottom: sun-top to sun-bottom). Logo and sliced-sun graphic only. */
    sunBottom: '#FF5A36',
    /** Text and icons on an accent fill (9:1 in both themes). */
    onAccent: '#000000',
    /** Switch on-state, done badges with a black check. */
    success: '#34C759',
    /** Success as text or a standalone icon. */
    successInk: '#207C37',
    /** Destructive actions: Delete Entry, Remove, Delete All Data. */
    danger: '#E9152D',
    /** Error messages and error rings on fields. */
    dangerInk: '#D70015',
    /** Liquid Glass controls on iPhone: tab bar, round toolbar buttons. Always with a 20px backdrop blur. */
    glass: 'rgba(255,255,255,0.72)',
    /** 0.5px border on glass controls. */
    glassEdge: 'rgba(0,0,0,0.08)',
    /** Dim layer behind sheets and dialogs. */
    scrim: 'rgba(0,0,0,0.25)',
  },
} as const;

export type ThemeName = keyof typeof colors;
export type ColorToken = keyof typeof colors.dark;

/** Logo and sliced-sun graphic only. Top to bottom. Never for text or UI fills. */
export const sunGradient = [colors.dark.sunTop, colors.dark.sunBottom] as const;

export const space = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

/** CSS font stacks for web. On iOS use the system font (SF Pro) for sans and mono; Manrope is bundled only for brand text. */
export const fontFamily = {
  sans: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", Inter, system-ui, sans-serif",
  mono: "ui-monospace, \"SF Mono\", Menlo, Consolas, monospace",
  brand: "Manrope, Inter, system-ui, sans-serif",
} as const;

export const text = {
  // Brand
  /** Marketing headlines and the App Store screenshots only. Never in the app UI, and never to retype the name: use the logo files. */
  brandDisplay: { family: 'brand', size: 48, lineHeight: 52, weight: 800, letterSpacing: -0.03 * 48 },
  // Titles
  /** Screen titles: Today, History, Settings. */
  largeTitle: { family: 'sans', size: 34, lineHeight: 41, weight: 700 },
  /** Unlock and setup headings, entry dates. */
  title1: { family: 'sans', size: 28, lineHeight: 34, weight: 700 },
  /** Dialog titles, empty states. */
  title2: { family: 'sans', size: 22, lineHeight: 28, weight: 700 },
  // Text
  /** Row titles, buttons, section names inside cards. */
  headline: { family: 'sans', size: 17, lineHeight: 22, weight: 600 },
  /** Entry text, form fields, list rows. */
  body: { family: 'sans', size: 17, lineHeight: 22, weight: 400 },
  /** Subtitles, explanations under titles, chips. */
  callout: { family: 'sans', size: 15, lineHeight: 20, weight: 400 },
  /** Group headers and footers, field labels, privacy notes. */
  footnote: { family: 'sans', size: 13, lineHeight: 18, weight: 400 },
  /** Weekday letters, badges. Never for sentences. */
  caption: { family: 'sans', size: 12, lineHeight: 16, weight: 600 },
  // Keys and codes
  /** Device approval code. */
  codeDisplay: { family: 'mono', size: 40, lineHeight: 48, weight: 700, letterSpacing: 5 },
  /** Recovery keys. */
  key: { family: 'mono', size: 19, lineHeight: 26, weight: 600, letterSpacing: 1 },
} as const;

/** CSS box-shadow values (web). On iOS map to shadowColor, shadowOffset, shadowOpacity, shadowRadius. */
export const shadow = {
  float: { dark: '0 12px 32px rgba(0,0,0,0.5)', light: '0 12px 32px rgba(0,0,0,0.12)' },
  thumb: { dark: '0 3px 8px rgba(0,0,0,0.25)', light: '0 3px 8px rgba(0,0,0,0.25)' },
} as const;

/** Minimum touch target, from the HIG. */
export const minTouch = 44;
