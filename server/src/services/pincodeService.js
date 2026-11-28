import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let indexCache = null;

function toTitleCase(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bAnd\b/g, '&')
    .replace(/\bOf\b/g, 'of');
}

function normalizeStateForStorefront(rawState) {
  const titled = toTitleCase(rawState).trim();
  const map = {
    'Nct Of Delhi': 'Delhi',
    'Delhi': 'Delhi',
    'Jammu & Kashmir': 'Jammu & Kashmir',
    'Jammu And Kashmir': 'Jammu & Kashmir',
    'Dadra & Nagar Haveli And Daman & Diu': 'Dadra and Nagar Haveli and Daman and Diu',
    'Andaman & Nicobar Islands': 'Andaman and Nicobar Islands',
  };
  return map[titled] || titled;
}

function resolveDatasetPath() {
  const candidates = [
    process.env.PINCODE_CSV_PATH,
    path.resolve(__dirname, '../../../pincode-data/india-pincodes.csv'),
    path.resolve(__dirname, '../../data/india-pincodes.csv'),
    path.resolve(process.cwd(), '../pincode-data/india-pincodes.csv'),
    path.resolve(process.cwd(), 'pincode-data/india-pincodes.csv'),
    path.resolve(process.cwd(), 'data/india-pincodes.csv'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('india-pincodes.csv dataset not found on server');
}

function parseCsvLine(line) {
  // Fast path: standard unquoted CSV row (pincode,post_office,district,state)
  if (!line.includes('"')) {
    return line.split(',');
  }
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

export function getPincodeIndex() {
  if (indexCache) return indexCache;

  const csvPath = resolveDatasetPath();
  const raw = fs.readFileSync(csvPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const records = [];
  const byExactPin = new Map();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const cols = parseCsvLine(line);
    const pincode = String(cols[0] || '').trim();
    const postOffice = String(cols[1] || '').trim();
    const districtRaw = String(cols[2] || '').trim();
    const stateRaw = String(cols[3] || '').trim();
    if (!pincode || !postOffice) continue;

    const district = toTitleCase(districtRaw);
    const state = normalizeStateForStorefront(stateRaw);

    const rec = {
      pincode,
      postOffice,
      district,
      state,
      _poLower: postOffice.toLowerCase(),
      _distLower: district.toLowerCase(),
      _stateLower: state.toLowerCase(),
    };
    records.push(rec);

    let bucket = byExactPin.get(pincode);
    if (!bucket) {
      bucket = [];
      byExactPin.set(pincode, bucket);
    }
    bucket.push(rec);
  }

  const sortedPins = Array.from(byExactPin.keys()).sort();

  indexCache = {
    records,
    byExactPin,
    sortedPins,
    stats: {
      totalRecords: records.length,
      uniquePincodes: byExactPin.size,
      csvPath,
    },
  };

  return indexCache;
}

function toPublicRecord(rec) {
  return {
    pincode: rec.pincode,
    postOffice: rec.postOffice,
    district: rec.district,
    state: rec.state,
  };
}

function lowerBoundPrefix(sortedPins, prefix) {
  let lo = 0;
  let hi = sortedPins.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedPins[mid] < prefix) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function lookupExactPincode(pincode, { limit = 50 } = {}) {
  const cleanPin = String(pincode || '').trim();
  if (!/^\d{6}$/.test(cleanPin)) {
    return { validFormat: false, results: [], totalMatches: 0 };
  }
  const { byExactPin } = getPincodeIndex();
  const bucket = byExactPin.get(cleanPin) || [];
  const max = Math.min(Math.max(Number(limit) || 50, 1), 100);
  return {
    validFormat: true,
    results: bucket.slice(0, max).map(toPublicRecord),
    totalMatches: bucket.length,
  };
}

export function searchPincodes({ q = '', district = '', state = '', limit = 12 } = {}) {
  const query = String(q || '').trim();
  const distFilter = String(district || '').trim().toLowerCase();
  const stateFilter = String(state || '').trim().toLowerCase();
  const max = Math.min(Math.max(Number(limit) || 12, 1), 25);

  if (!query) {
    return { results: [], totalMatches: 0, query };
  }

  const { records, byExactPin, sortedPins } = getPincodeIndex();
  const matchesFilter = (rec) => {
    if (distFilter && !rec._distLower.includes(distFilter)) return false;
    if (stateFilter && !rec._stateLower.includes(stateFilter)) return false;
    return true;
  };

  // 1. Exact 6-digit PIN lookup
  if (/^\d{6}$/.test(query)) {
    const bucket = (byExactPin.get(query) || []).filter(matchesFilter);
    return {
      results: bucket.slice(0, max).map(toPublicRecord),
      totalMatches: bucket.length,
      query,
      mode: 'exact_pin',
    };
  }

  // 2. Numeric PIN-prefix suggestions (1-5 digits; require >= 2 digits for useful prefix)
  if (/^\d+$/.test(query)) {
    if (query.length < 2) {
      return { results: [], totalMatches: 0, query, mode: 'prefix_too_short' };
    }
    const startIdx = lowerBoundPrefix(sortedPins, query);
    const out = [];
    let totalMatches = 0;
    for (let i = startIdx; i < sortedPins.length; i++) {
      const pin = sortedPins[i];
      if (!pin.startsWith(query)) break;
      const bucket = byExactPin.get(pin);
      for (let j = 0; j < bucket.length; j++) {
        const rec = bucket[j];
        if (!matchesFilter(rec)) continue;
        totalMatches++;
        if (out.length < max) {
          out.push(toPublicRecord(rec));
        }
      }
    }
    return { results: out, totalMatches, query, mode: 'pin_prefix' };
  }

  // 3. Case-insensitive locality / post office search (>= 2 chars)
  if (query.length < 2) {
    return { results: [], totalMatches: 0, query, mode: 'query_too_short' };
  }

  const qLower = query.toLowerCase();
  const prefixMatches = [];
  const substringMatches = [];
  const districtMatches = [];
  let totalMatches = 0;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!matchesFilter(rec)) continue;

    if (rec._poLower.startsWith(qLower)) {
      totalMatches++;
      if (prefixMatches.length < max) prefixMatches.push(toPublicRecord(rec));
    } else if (rec._poLower.includes(qLower)) {
      totalMatches++;
      if (substringMatches.length < max) substringMatches.push(toPublicRecord(rec));
    } else if (rec._distLower.includes(qLower)) {
      totalMatches++;
      if (districtMatches.length < max) districtMatches.push(toPublicRecord(rec));
    }
  }

  const combined = [...prefixMatches, ...substringMatches, ...districtMatches].slice(0, max);
  return {
    results: combined,
    totalMatches,
    query,
    mode: 'locality',
  };
}
