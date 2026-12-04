/* CSV parsing and writing (RFC 4180 style: quoted fields, "" escapes, CRLF or LF). */
(function (root) {
  'use strict';

  function parse(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        rows.push(row); row = [];
      } else {
        field += c;
      }
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  /* Returns an array of objects keyed by the (trimmed) header row. */
  function parseObjects(text) {
    const rows = parse(text);
    if (!rows.length) return [];
    const header = rows[0].map(h => h.trim());
    return rows.slice(1).map(r => {
      const o = {};
      header.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i]; });
      return o;
    });
  }

  function escapeField(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function stringify(rows) {
    return rows.map(r => r.map(escapeField).join(',')).join('\r\n') + '\r\n';
  }

  /* Decode file bytes: UTF-8 if valid, otherwise Windows-1252 (Excel's usual export). */
  function decode(buffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (e) {
      return new TextDecoder('windows-1252').decode(buffer);
    }
  }

  const CSV = { parse, parseObjects, stringify, decode };
  if (typeof module !== 'undefined' && module.exports) module.exports = CSV;
  else root.CSV = CSV;
})(this);
