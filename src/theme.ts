let styles: CSSStyleDeclaration | null = null;
let colors = new Map<string, string>();
let revision = 0;

export function cssColor(property: string): string {
  if (!styles) styles = getComputedStyle(document.documentElement);
  let value = colors.get(property);
  if (!value) {
    value = styles.getPropertyValue(property).trim();
    if (!value) throw new Error(`Missing theme color ${property}`);
    colors.set(property, value);
  }
  return value;
}

export function refreshThemeColors(): void {
  styles = getComputedStyle(document.documentElement);
  colors = new Map();
  revision++;
}

export function themeRevision(): number {
  return revision;
}
