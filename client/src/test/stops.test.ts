import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_ROWS, formatClock, formatDuration, parseClock, parseStopsCsv, protectCell } from '../../../shared/stops';

const csv = (...lines: string[]) => lines.join('\n');

describe('stop CSV import', () => {
  it('reads required and optional columns in any order and reports ignored columns', () => {
    const result = parseStopsCsv(csv(
      'lng,Name,lat,vehicle,window_start,window_end,service_minutes,address,notes,priority',
      '24.7453,Depot,59.4338,,,,,Vabaduse 1,Start,high',
      '24.729,Telliskivi 60a,59.4398,Van A,09:00,11:30,7.5,"Telliskivi 60a, Tallinn",Ring twice,low',
    ), 'stops.csv');
    expect(result.ok).toBe(true);
    expect(result.dataRows).toBe(2);
    expect(result.ignoredColumns).toEqual(['priority']);
    expect(result.vehicles).toEqual(['Van A']);
    expect(result.stops[1]).toEqual({
      name: 'Telliskivi 60a', lat: 59.4398, lng: 24.729, vehicle: 'Van A',
      windowStart: 540, windowEnd: 690, serviceMinutes: 7.5, address: 'Telliskivi 60a, Tallinn', notes: 'Ring twice', line: 3,
    });
    expect(result.stops[0].windowStart).toBeUndefined();
  });

  it('handles a byte order mark, CRLF, lone CR and a missing final newline the same way', () => {
    const body = 'name,lat,lng\r\nA,59.1,24.1\r\nB,59.2,24.2';
    for (const text of [`\uFEFF${body}`, body, body.replace(/\r\n/g, '\r'), `${body}\r\n\r\n`]) {
      const result = parseStopsCsv(text);
      expect(result.ok).toBe(true);
      expect(result.stops.map((stop) => [stop.name, stop.line])).toEqual([['A', 2], ['B', 3]]);
    }
  });

  it('reads quoted values with commas, doubled quotes and line breaks, and counts real file lines', () => {
    const result = parseStopsCsv(csv(
      'name,lat,lng,notes',
      '"Cafe ""Nord"", Rotermanni",59.4385,24.757,"first line',
      'second line"',
      'Bad row,95,24.7,',
      'After,59.4,24.7,',
    ), 'stops.csv');
    expect(result.ok).toBe(true);
    expect(result.stops[0]).toMatchObject({ name: 'Cafe "Nord", Rotermanni', notes: 'first line\nsecond line', line: 2 });
    expect(result.stops[1].line).toBe(5);
    expect(result.issues.map((issue) => issue.line)).toEqual([4]);
    expect(result.issues[0].text).toBe('stops.csv, line 4, lat: expected a number from -90 to 90, got "95".');
  });

  it('skips a minority of bad rows and reports each with its line, field and expected value', () => {
    const result = parseStopsCsv(csv(
      'name,lat,lng,window_start,window_end',
      'One,59.1,24.1,,',
      'Two,abc,24.2,,',
      '',
      ',59.3,24.3,,',
      'Four,59.4,200,,',
      'Five,59.5,24.5,25:00,',
      'Six,59.6,24.6,10:00,09:00',
      'Seven,59.7,24.7,,',
      'Eight,59.8,24.8,,',
      'Nine,59.9,24.9,,',
      'Ten,59.95,24.95,,',
      'Eleven,59.96,24.96,,',
      'Twelve,59.97,24.97,,',
    ), 'route.csv');
    expect(result.ok).toBe(true);
    expect(result.skippedRows).toBe(5);
    expect(result.stops.map((stop) => stop.name)).toEqual(['One', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']);
    expect(result.issues.map((issue) => [issue.line, issue.field])).toEqual([[3, 'lat'], [5, 'name'], [6, 'lng'], [7, 'window_start'], [8, 'window_end']]);
    expect(result.issues[0].text).toBe('route.csv, line 3, lat: expected a number such as 59.4385, got "abc".');
    expect(result.issues[4].text).toBe('route.csv, line 8, window_end: expected a time after window_start 10:00, got 09:00 (a window across midnight is not supported).');
  });

  it('refuses the file when half or more of the rows are bad', () => {
    const result = parseStopsCsv(csv('name,lat,lng', 'A,59.1,24.1', 'B,north,24.2'), 'half.csv');
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual([]);
    expect(result.fatal).toContain('1 of 2 rows are not valid, so nothing was imported');
    expect(result.fatal).toContain('half.csv, line 3, lat');
  });

  it('refuses a file without a usable header, naming what is missing and what was found', () => {
    expect(parseStopsCsv('', 'a.csv').fatal).toContain('a.csv is empty');
    expect(parseStopsCsv(',,,\n', 'a.csv').fatal).toContain('no text');
    expect(parseStopsCsv('name,lat\nA,59.1', 'a.csv').fatal).toBe('a.csv, line 1: the header row needs the columns name, lat, lng; missing lng. Found: name, lat.');
    expect(parseStopsCsv('59.1,24.1\n59.2,24.2', 'a.csv').fatal).toContain('missing name, lat, lng');
    expect(parseStopsCsv('name,lat,lng,lat\nA,1,2,3', 'a.csv').fatal).toBe('a.csv, line 1: the column "lat" appears twice (columns 2 and 4). Expected each column once.');
    expect(parseStopsCsv('name,lat,lng\n', 'a.csv').fatal).toContain('a header row but no stops');
  });

  it('reports a quoted value that never closes at the line where it opened', () => {
    const result = parseStopsCsv('name,lat,lng\nA,59.1,24.1\n"B,59.2,24.2\nC,59.3,24.3', 'q.csv');
    expect(result.ok).toBe(false);
    expect(result.fatal).toBe('q.csv, line 3: a quoted value is never closed. Expected a closing double quote, found the end of the file.');
  });

  it('skips blank lines and separator-only lines without counting them as rows', () => {
    const result = parseStopsCsv('name,lat,lng\n\nA,59.1,24.1\n,,\n   ,  ,\nB,59.2,24.2\n', 'b.csv');
    expect(result.ok).toBe(true);
    expect(result.dataRows).toBe(2);
    expect(result.stops.map((stop) => stop.line)).toEqual([3, 6]);
  });

  it('rejects a row with more values than the header, as an unquoted comma would cause', () => {
    const result = parseStopsCsv(csv('name,lat,lng', 'A,59.1,24.1', 'B,59.2,24.2', 'C,59.3,24.3', 'Main St, 5,59.4,24.4'), 'c.csv');
    expect(result.ok).toBe(true);
    expect(result.issues[0].text).toBe('c.csv, line 5: expected 3 values to match the header, got 4 (a value that contains a comma needs double quotes).');
  });

  it('flags 0,0 as a missing location and rejects non-decimal numbers', () => {
    const result = parseStopsCsv(csv('name,lat,lng', 'A,59.1,24.1', 'B,59.2,24.2', 'C,59.3,24.3', 'D,59.4,24.4', 'E,59.5,24.5', 'Null island,0,0', 'Exp,1e2,5', 'Hex,0x10,5', 'Nan,NaN,5'), 'd.csv');
    expect(result.ok).toBe(true);
    expect(result.issues.map((issue) => issue.line)).toEqual([7, 8, 9, 10]);
    expect(result.issues[0].text).toContain('got lat 0 and lng 0');
    expect(parseStopsCsv(csv('name,lat,lng', 'Zero,0,24.1', 'Equator,59.1,0'), 'e.csv').ok).toBe(true);
  });

  it('reads semicolon files with decimal commas and refuses a decimal comma in a comma file', () => {
    const semicolon = parseStopsCsv('name;lat;lng;service_minutes\nA;59,4385;24,757;7,5\nB;-1,5;-70,25;\n', 's.csv');
    expect(semicolon.ok).toBe(true);
    expect(semicolon.stops[0]).toMatchObject({ lat: 59.4385, lng: 24.757, serviceMinutes: 7.5 });
    expect(semicolon.stops[1]).toMatchObject({ lat: -1.5, lng: -70.25 });
    const tab = parseStopsCsv('name\tlat\tlng\nA\t59.1\t24.1\nB\t59.2\t24.2', 't.csv');
    expect(tab.stops).toHaveLength(2);
    const comma = parseStopsCsv('name,lat,lng\nA,59.1,24.1\nB,"59,2",24.2\nC,59.3,24.3', 'c.csv');
    expect(comma.issues[0].text).toBe('c.csv, line 3, lat: expected a number such as 59.4385 (use a dot, not a comma, for decimals), got "59,2".');
  });

  it('validates service minutes and time of day strictly', () => {
    const times = parseStopsCsv('name,lat,lng,window_start\nA,59.1,24.1,24:00\nB,59.2,24.2,12:60\nC,59.3,24.3,9:5\nD,59.4,24.4,09:00\nE,59.5,24.5,10:00\nF,59.6,24.6,\nG,59.7,24.7,', 't.csv');
    expect(times.issues.map((issue) => issue.line)).toEqual([2, 3, 4]);
    expect(times.issues[0].text).toBe('t.csv, line 2, window_start: expected a time of day as HH:MM from 00:00 to 23:59, got "24:00".');
    const good = parseStopsCsv('name,lat,lng,window_start,window_end,service_minutes\nA,59.1,24.1,9:05,23:59,0\nB,59.2,24.2,,,1440\nC,59.3,24.3,,,', 'g.csv');
    expect(good.stops[0]).toMatchObject({ windowStart: 545, windowEnd: 1439, serviceMinutes: 0 });
    expect(good.stops[1].serviceMinutes).toBe(1440);
    const bad = parseStopsCsv('name,lat,lng,service_minutes\nA,59.1,24.1,5\nB,59.2,24.2,5\nC,59.3,24.3,5\nD,59.4,24.4,5\nE,59.5,24.5,5\nF,59.6,24.6,-5\nG,59.7,24.7,x\nH,59.8,24.8,1441', 'h.csv');
    expect(bad.issues.map((issue) => issue.line)).toEqual([7, 8, 9]);
    expect(bad.issues[2].text).toBe('h.csv, line 9, service_minutes: expected minutes from 0 to 1440, got "1441".');
  });

  it('treats vehicle names that differ only in case or spacing as one vehicle', () => {
    const result = parseStopsCsv(csv('name,lat,lng,vehicle', 'A,59.1,24.1,Van  A', 'B,59.2,24.2,van a', 'C,59.3,24.3,Van B', 'D,59.4,24.4,'), 'v.csv');
    expect(result.vehicles).toEqual(['Van A', 'Van B']);
    expect(result.stops.map((stop) => stop.vehicle)).toEqual(['Van A', 'Van A', 'Van B', '']);
  });

  it('undoes the apostrophe an export puts before text that a spreadsheet would run as a formula', () => {
    expect(protectCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(protectCell('-note')).toBe("'-note");
    expect(protectCell('Plain')).toBe('Plain');
    const result = parseStopsCsv("name,lat,lng,notes\n'=SUM(A1),59.1,24.1,'@home\nIt's,59.2,24.2,'quoted", 'p.csv');
    expect(result.stops.map((stop) => [stop.name, stop.notes])).toEqual([['=SUM(A1)', '@home'], ["It's", "'quoted"]]);
  });

  it('refuses a file with more rows than the limit', () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, index) => `S${index},59.${String(index % 90).padStart(2, '0')},24.1`);
    const result = parseStopsCsv(['name,lat,lng', ...rows].join('\n'), 'big.csv');
    expect(result.ok).toBe(false);
    expect(result.fatal).toBe(`big.csv has ${MAX_IMPORT_ROWS + 1} stops. Expected at most ${MAX_IMPORT_ROWS}; split the file.`);
  });
});

describe('clock helpers', () => {
  it('parses and formats times of day', () => {
    expect(parseClock('00:00')).toBe(0);
    expect(parseClock(' 7:05 ')).toBe(425);
    expect(parseClock('23:59')).toBe(1439);
    for (const bad of ['24:00', '12:60', '1205', '12:5', 'noon', '']) expect(parseClock(bad)).toBeNull();
    expect(formatClock(425)).toBe('07:05');
    expect(formatClock(1450)).toBe('00:10 +1d');
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(59.6)).toBe('1 h 00 min');
    expect(formatDuration(125)).toBe('2 h 05 min');
  });
});
