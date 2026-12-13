/**
 * Reading a list of stops from CSV text.
 *
 * Required columns: name, lat, lng. Optional: vehicle, window_start,
 * window_end, service_minutes, address, notes. The header row is required and
 * columns can come in any order. A byte order mark, CRLF line ends, quoted
 * values and quoted values that span lines are handled. A minority of bad rows
 * is skipped and reported with the line number in the file; when half or more
 * of the rows are bad the whole file is refused, since that usually means the
 * wrong columns or the wrong file.
 */

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_NAME_LENGTH = 120;
export const MAX_VEHICLE_NAME_LENGTH = 60;
export const MAX_TEXT_LENGTH = 500;
export const MAX_SERVICE_MINUTES = 1440;

export const REQUIRED_COLUMNS = ['name', 'lat', 'lng'] as const;
export const OPTIONAL_COLUMNS = ['vehicle', 'window_start', 'window_end', 'service_minutes', 'address', 'notes'] as const;

export interface ImportedStop {
  name: string;
  lat: number;
  lng: number;
  /** Vehicle name as written in the file, empty when the row has none. */
  vehicle: string;
  /** Minutes after midnight. */
  windowStart?: number;
  windowEnd?: number;
  serviceMinutes?: number;
  address?: string;
  notes?: string;
  /** Line of the file where the row starts. */
  line: number;
}

export interface CsvIssue {
  /** Line of the file, counted from 1 for the first line including the header. 0 when the issue is about the file as a whole. */
  line: number;
  field?: string;
  /** Complete sentence that starts with the file name and the line. */
  text: string;
}

export interface ParsedStops {
  ok: boolean;
  source: string;
  stops: ImportedStop[];
  /** Distinct vehicle names in order of first appearance, ignoring case. */
  vehicles: string[];
  issues: CsvIssue[];
  /** Number of data rows that were skipped. */
  skippedRows: number;
  /** Number of non-blank data rows found. */
  dataRows: number;
  /** Header columns that are not part of the format and were ignored. */
  ignoredColumns: string[];
  /** Set when ok is false: why nothing can be imported. */
  fatal?: string;
}

/** `9:05` or `09:05` to minutes after midnight, or null when it is not a time of day. */
export function parseClock(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Minutes after midnight to `HH:MM`. Past midnight the clock wraps and `+1d` follows. */
export function formatClock(minutes: number): string {
  const whole = Math.round(minutes);
  const days = Math.floor(whole / 1440);
  const within = whole - days * 1440;
  const text = `${String(Math.floor(within / 60)).padStart(2, '0')}:${String(within % 60).padStart(2, '0')}`;
  return days > 0 ? `${text} +${days}d` : text;
}

/** `1 h 05 min` style text for a duration in minutes. */
export function formatDuration(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) return `${whole} min`;
  return `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, '0')} min`;
}

interface RawRecord {
  line: number;
  fields: string[];
}

class UnclosedQuote extends Error {
  constructor(public line: number) {
    super('unclosed quote');
  }
}

function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) {
      // The first line that holds any text is the header.
      if (counts[','] + counts[';'] + counts['\t'] > 0) break;
    } else if (!quoted && char in counts) counts[char] += 1;
  }
  const best = Object.entries(counts).sort((left, right) => right[1] - left[1])[0];
  return best[1] > 0 ? best[0] : ',';
}

function tokenize(text: string, delimiter: string): RawRecord[] {
  const records: RawRecord[] = [];
  let fields: string[] = [];
  let value = '';
  let quoted = false;
  let wasQuoted = false;
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;

  const endField = () => {
    fields.push(value);
    value = '';
    wasQuoted = false;
  };
  const endRecord = () => {
    endField();
    records.push({ line: recordLine, fields });
    fields = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          value += '"';
          index += 1;
        } else quoted = false;
      } else {
        if (char === '\n') line += 1;
        else if (char === '\r') {
          if (text[index + 1] === '\n') index += 1;
          line += 1;
          value += '\n';
          continue;
        }
        value += char;
      }
      continue;
    }
    if (char === '"' && value === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
      quoteLine = line;
    } else if (char === delimiter) endField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endRecord();
      line += 1;
      recordLine = line;
    } else value += char;
  }
  if (quoted) throw new UnclosedQuote(quoteLine);
  if (value !== '' || fields.length > 0 || wasQuoted) endRecord();
  return records;
}

const DECIMAL = /^[+-]?(\d+([.,]\d+)?|[.,]\d+)$/;

/** Undoes the apostrophe the exporter puts in front of text that a spreadsheet could read as a formula. */
function unprotect(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

/** Spreadsheets run text that starts with one of these as a formula, so an export puts an apostrophe in front. */
export function protectCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

const quote = (value: string): string => `"${value.length > 40 ? `${value.slice(0, 40)}...` : value}"`;

/** Reads stops from CSV text. `source` is the file name, or a phrase such as "the pasted text". */
export function parseStopsCsv(input: string, source = 'the pasted text'): ParsedStops {
  const result: ParsedStops = { ok: false, source, stops: [], vehicles: [], issues: [], skippedRows: 0, dataRows: 0, ignoredColumns: [] };
  const fail = (fatal: string, line = 0): ParsedStops => {
    result.fatal = fatal;
    result.issues.push({ line, text: fatal });
    return result;
  };

  const text = input.startsWith('﻿') ? input.slice(1) : input;
  if (text.trim() === '') return fail(`${source} is empty. Expected a header row with name, lat and lng, then one stop per line.`);

  const delimiter = detectDelimiter(text);
  let records: RawRecord[];
  try {
    records = tokenize(text, delimiter);
  } catch (error) {
    if (error instanceof UnclosedQuote) {
      return fail(`${source}, line ${error.line}: a quoted value is never closed. Expected a closing double quote, found the end of the file.`, error.line);
    }
    throw error;
  }

  const isBlank = (record: RawRecord) => record.fields.every((field) => field.trim() === '');
  const nonBlank = records.filter((record) => !isBlank(record));
  if (nonBlank.length === 0) return fail(`${source} has no text in it. Expected a header row with name, lat and lng, then one stop per line.`);
  const header = nonBlank[0];
  const names = header.fields.map((field) => field.trim().toLowerCase());
  const known: readonly string[] = [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS];
  const column: Record<string, number> = {};
  for (const [position, name] of names.entries()) {
    if (!known.includes(name)) {
      if (name !== '') result.ignoredColumns.push(header.fields[position].trim());
      continue;
    }
    if (name in column) return fail(`${source}, line ${header.line}: the column "${name}" appears twice (columns ${column[name] + 1} and ${position + 1}). Expected each column once.`, header.line);
    column[name] = position;
  }
  const missing = REQUIRED_COLUMNS.filter((name) => !(name in column));
  if (missing.length > 0) {
    const found = header.fields.map((field) => field.trim()).filter(Boolean).join(', ') || 'nothing';
    return fail(`${source}, line ${header.line}: the header row needs the columns ${REQUIRED_COLUMNS.join(', ')}; missing ${missing.join(', ')}. Found: ${found}.`, header.line);
  }

  const rows = nonBlank.slice(1);
  if (rows.length > MAX_IMPORT_ROWS) {
    return fail(`${source} has ${rows.length} stops. Expected at most ${MAX_IMPORT_ROWS}; split the file.`);
  }
  result.dataRows = rows.length;
  if (rows.length === 0) return fail(`${source} has a header row but no stops. Expected one stop per line under the header.`, header.line);

  const vehicleKeys = new Map<string, string>();
  const stops: ImportedStop[] = [];
  const issues: CsvIssue[] = [];
  const skipped = new Set<number>();

  for (const row of rows) {
    const complaints: Array<{ field: string; message: string }> = [];
    const complain = (field: string, message: string) => complaints.push({ field, message });
    if (row.fields.length > names.length) {
      complain('row', `expected ${names.length} values to match the header, got ${row.fields.length} (a value that contains a comma needs double quotes)`);
    }
    const cell = (name: string): string => {
      const index = column[name];
      return index === undefined ? '' : (row.fields[index] ?? '').trim();
    };
    const decimal = (value: string): number => Number(delimiter === ',' ? value : value.replace(',', '.'));
    const coordinate = (field: 'lat' | 'lng', limit: number): number => {
      const raw = cell(field);
      if (raw === '') {
        complain(field, `expected a number from -${limit} to ${limit}, got an empty value`);
        return NaN;
      }
      if (!DECIMAL.test(raw) || (delimiter === ',' && raw.includes(','))) {
        complain(field, `expected a number such as 59.4385${raw.includes(',') && delimiter === ',' ? ' (use a dot, not a comma, for decimals)' : ''}, got ${quote(raw)}`);
        return NaN;
      }
      const value = decimal(raw);
      if (!Number.isFinite(value) || Math.abs(value) > limit) {
        complain(field, `expected a number from -${limit} to ${limit}, got ${quote(raw)}`);
        return NaN;
      }
      return value;
    };

    const name = unprotect(cell('name'));
    if (name === '') complain('name', 'expected a name for the stop, got an empty value');
    else if (name.length > MAX_NAME_LENGTH) complain('name', `expected at most ${MAX_NAME_LENGTH} characters, got ${name.length}`);
    const lat = coordinate('lat', 90);
    const lng = coordinate('lng', 180);
    if (lat === 0 && lng === 0) complain('lat', 'expected the real coordinates, got lat 0 and lng 0 (usually a missing location)');

    let vehicle = unprotect(cell('vehicle')).replace(/\s+/g, ' ');
    if (vehicle.length > MAX_VEHICLE_NAME_LENGTH) {
      complain('vehicle', `expected at most ${MAX_VEHICLE_NAME_LENGTH} characters, got ${vehicle.length}`);
      vehicle = '';
    }

    const timeOf = (field: 'window_start' | 'window_end'): number | undefined => {
      const raw = cell(field);
      if (raw === '') return undefined;
      const minutes = parseClock(raw);
      if (minutes === null) complain(field, `expected a time of day as HH:MM from 00:00 to 23:59, got ${quote(raw)}`);
      return minutes ?? undefined;
    };
    const windowStart = timeOf('window_start');
    const windowEnd = timeOf('window_end');
    if (windowStart !== undefined && windowEnd !== undefined && windowEnd < windowStart) {
      complain('window_end', `expected a time after window_start ${formatClock(windowStart)}, got ${formatClock(windowEnd)} (a window across midnight is not supported)`);
    }

    let serviceMinutes: number | undefined;
    const serviceRaw = cell('service_minutes');
    if (serviceRaw !== '') {
      const value = DECIMAL.test(serviceRaw) && !serviceRaw.startsWith('-') ? decimal(serviceRaw) : NaN;
      if (Number.isFinite(value) && value >= 0 && value <= MAX_SERVICE_MINUTES) serviceMinutes = value;
      else complain('service_minutes', `expected minutes from 0 to ${MAX_SERVICE_MINUTES}, got ${quote(serviceRaw)}`);
    }

    const address = unprotect(cell('address'));
    const notes = unprotect(cell('notes'));
    if (address.length > MAX_TEXT_LENGTH) complain('address', `expected at most ${MAX_TEXT_LENGTH} characters, got ${address.length}`);
    if (notes.length > MAX_TEXT_LENGTH) complain('notes', `expected at most ${MAX_TEXT_LENGTH} characters, got ${notes.length}`);

    if (complaints.length > 0) {
      skipped.add(row.line);
      for (const { field, message } of complaints) {
        issues.push({ line: row.line, field, text: field === 'row' ? `${source}, line ${row.line}: ${message}.` : `${source}, line ${row.line}, ${field}: ${message}.` });
      }
      continue;
    }

    if (vehicle !== '' && !vehicleKeys.has(vehicle.toLowerCase())) vehicleKeys.set(vehicle.toLowerCase(), vehicle);
    const stop: ImportedStop = { name, lat, lng, vehicle: vehicle === '' ? '' : (vehicleKeys.get(vehicle.toLowerCase()) ?? vehicle), line: row.line };
    if (windowStart !== undefined) stop.windowStart = windowStart;
    if (windowEnd !== undefined) stop.windowEnd = windowEnd;
    if (serviceMinutes !== undefined) stop.serviceMinutes = serviceMinutes;
    if (address !== '') stop.address = address;
    if (notes !== '') stop.notes = notes;
    stops.push(stop);
  }

  result.skippedRows = skipped.size;
  result.issues = issues;
  if (skipped.size * 2 >= rows.length) {
    const first = issues[0];
    return fail(`${source}: ${skipped.size} of ${rows.length} rows are not valid, so nothing was imported. A file is accepted when fewer than half of its rows have a problem. First problem: ${first.text}`);
  }
  if (stops.length < 2) {
    return fail(`${source} has ${stops.length} valid stop${stops.length === 1 ? '' : 's'}. Expected the depot as the first row and at least one more stop to plan.`);
  }
  result.ok = true;
  result.stops = stops;
  result.vehicles = [...vehicleKeys.values()];
  return result;
}
