/** Word list (design docs/designs/word_list_design.md §8): one entry per line, `=` joins spellings. */

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/gu;
const SPACES_AROUND_EQUALS = /\s*=\s*/gu;
const PIECES_MAX = 50;
const PIECE_MAX = 60;

/** Clean lines of the word list: no control characters, `=` pressed against its words, trimmed, unique. */
export function termLines(text: string): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r\n|\r|\n/u)) {
    const line = cleanLine(raw);
    if (!line.replaceAll('=', '') || seen.has(line)) continue; // a lone = names nothing
    seen.add(line);
    lines.push(line);
  }
  return lines;
}

/** Every piece of the word list once, in order: at most 50 pieces, each at most 60 characters. */
export function termPieces(text: string): string[] {
  const pieces: string[] = [];
  const seen = new Set<string>();
  for (const line of termLines(text)) {
    for (const piece of line.split('=').map((part) => part.trim())) addPiece(pieces, seen, piece);
  }
  return pieces;
}

const cleanLine = (raw: string): string => raw.replace(CONTROL, ' ').replace(SPACES_AROUND_EQUALS, '=').trim();

function addPiece(pieces: string[], seen: Set<string>, piece: string): void {
  if (pieces.length >= PIECES_MAX) return;
  if (!piece || piece.length > PIECE_MAX || seen.has(piece)) return;
  seen.add(piece);
  pieces.push(piece);
}
