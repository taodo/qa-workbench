export interface CsvRow { columns: string[]; line: number }

export class CsvError extends Error {
  constructor(message: string, readonly line: number) { super(message); }
}

export function* csvRows(input: string): Generator<CsvRow> {
  const text = input.replace(/^\uFEFF/, '');
  let line = 1;
  let start = line;
  let columns: string[] = [];
  let field = '';
  let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start';
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (state === 'quoted') {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') state = 'closed';
      else { field += char; if (char === '\n') line++; }
    } else if (char === ',' || char === '\r' || char === '\n') {
      columns.push(field);
      field = '';
      state = 'start';
      if (char !== ',') {
        if (char === '\r' && text[index + 1] === '\n') index++;
        yield { columns, line: start };
        columns = [];
        line++;
        start = line;
      }
    } else if (char === '"' && state === 'start') state = 'quoted';
    else if (state === 'closed' || char === '"') throw new CsvError('Invalid CSV quoting.', line);
    else { field += char; state = 'plain'; }
  }
  if (state === 'quoted') throw new CsvError('Unterminated quoted field.', start);
  if (columns.length || state !== 'start') yield { columns: [...columns, field], line: start };
}
