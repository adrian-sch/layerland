declare module 'opentype.js' {
  export interface Command { type: 'M' | 'L' | 'Q' | 'C' | 'Z'; x: number; y: number; x1: number; y1: number; x2: number; y2: number }
  export interface Glyph { advanceWidth?: number; getPath(x: number, y: number, size: number): { commands: Command[] } }
  export interface Font {
    unitsPerEm: number; tables: { os2?: { sCapHeight?: number } };
    charToGlyphIndex(c: string): number;
    forEachGlyph(text: string, x: number, y: number, size: number, options: { kerning?: boolean }, cb: (g: Glyph, x: number, y: number) => void): number;
  }
  export function parse(b: ArrayBuffer): Font;
}
