const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');


const SCHEMA_VERSION = 1;

function tagName(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (value && typeof value === 'object') {
    const candidate = value.tag ?? value.name;
    return typeof candidate === 'string' ? candidate.trim() : '';
  }
  return '';
}

function tagsFromRecord(value) {
  const values = Array.isArray(value)
    ? value
    : value?.tags ?? value?.tagList;
  if (!Array.isArray(values)) {
    return null;
  }
  return [...new Set(values.map(tagName).filter(Boolean))];
}

function artworkRecords(document) {
  if (Array.isArray(document)) {
    return document.map((value, index) => ({
      id: String(value?.id ?? value?.illustId ?? index),
      tags: tagsFromRecord(value),
    })).filter((record) => record.tags !== null);
  }
  if (!document || typeof document !== 'object') {
    throw new Error('tags.json must contain an object or array');
  }

  for (const key of ['artworks', 'items', 'entries']) {
    if (document[key] && typeof document[key] === 'object') {
      return artworkRecords(document[key]);
    }
  }

  return Object.entries(document)
    .map(([id, value]) => ({ id, tags: tagsFromRecord(value) }))
    .filter((record) => record.tags !== null);
}

function openDatabase(databasePath) {
  const resolved = path.resolve(databasePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const database = new DatabaseSync(resolved);
  database.exec('PRAGMA busy_timeout = 10000');
  const schemaVersion = database.prepare(
    'PRAGMA user_version',
  ).get().user_version;
  if (schemaVersion !== 0 && schemaVersion !== SCHEMA_VERSION) {
    database.close();
    throw new Error(
      `Unsupported TAG metadata schema version: ${schemaVersion}`,
    );
  }
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA synchronous = NORMAL');
  database.exec(`
    CREATE TABLE IF NOT EXISTS artworks (
      illust_id TEXT PRIMARY KEY,
      tags_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      source TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS legacy_imports (
      source_path TEXT PRIMARY KEY,
      size INTEGER NOT NULL,
      mtime_ns INTEGER NOT NULL,
      record_count INTEGER NOT NULL,
      imported_at TEXT NOT NULL
    );
  `);
  if (schemaVersion === 0) {
    database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
  return { database, path: resolved };
}

function mergeTags(current, incoming) {
  return [...new Set([...current, ...incoming])];
}

function importDocument(databasePath, document, sourcePath = 'legacy-json') {
  const { database } = openDatabase(databasePath);
  let sourceStat = null;
  try {
    sourceStat = fs.statSync(sourcePath, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') {
      database.close();
      throw error;
    }
  }
  if (sourceStat) {
    const previous = database.prepare(`
      SELECT
        CAST(size AS TEXT) AS size,
        CAST(mtime_ns AS TEXT) AS mtime_ns,
        record_count
      FROM legacy_imports
      WHERE source_path = ?
    `).get(path.resolve(sourcePath));
    if (previous
        && BigInt(previous.size) === sourceStat.size
        && BigInt(previous.mtime_ns) === sourceStat.mtimeNs) {
      database.close();
      return { imported: Number(previous.record_count), changed: 0 };
    }
  }

  const records = artworkRecords(document);
  const select = database.prepare(
    'SELECT tags_json, fetched_at FROM artworks WHERE illust_id = ?',
  );
  const upsert = database.prepare(`
    INSERT INTO artworks (
      illust_id,
      tags_json,
      fetched_at,
      updated_at,
      source
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(illust_id) DO UPDATE SET
      tags_json = excluded.tags_json,
      updated_at = excluded.updated_at,
      source = excluded.source
  `);
  const rememberImport = database.prepare(`
    INSERT INTO legacy_imports (
      source_path,
      size,
      mtime_ns,
      record_count,
      imported_at
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(source_path) DO UPDATE SET
      size = excluded.size,
      mtime_ns = excluded.mtime_ns,
      record_count = excluded.record_count,
      imported_at = excluded.imported_at
  `);
  const now = new Date().toISOString();
  let changed = 0;
  database.exec('BEGIN IMMEDIATE');
  try {
    for (const record of records) {
      const existing = select.get(record.id);
      const currentTags = existing
        ? tagsFromRecord(JSON.parse(existing.tags_json)) ?? []
        : [];
      const merged = mergeTags(currentTags, record.tags);
      if (existing && merged.length === currentTags.length) {
        continue;
      }
      upsert.run(
        record.id,
        JSON.stringify(merged),
        existing?.fetched_at ?? now,
        now,
        `legacy-json:${sourcePath}`,
      );
      changed += 1;
    }
    if (sourceStat) {
      rememberImport.run(
        path.resolve(sourcePath),
        sourceStat.size,
        sourceStat.mtimeNs,
        records.length,
        now,
      );
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  } finally {
    database.close();
  }
  return { imported: records.length, changed };
}

function loadRecords(databasePath, artworkIds) {
  if (!databasePath || !fs.existsSync(databasePath)) {
    return [];
  }
  const ids = [...new Set([...artworkIds].map(String))];
  if (!ids.length) {
    return [];
  }
  const { database } = openDatabase(databasePath);
  const records = [];
  try {
    for (let start = 0; start < ids.length; start += 500) {
      const group = ids.slice(start, start + 500);
      const placeholders = group.map(() => '?').join(',');
      const rows = database.prepare(`
        SELECT illust_id, tags_json
        FROM artworks
        WHERE illust_id IN (${placeholders})
      `).all(...group);
      for (const row of rows) {
        records.push({
          id: String(row.illust_id),
          tags: tagsFromRecord(JSON.parse(row.tags_json)) ?? [],
        });
      }
    }
  } finally {
    database.close();
  }
  return records;
}

module.exports = {
  artworkRecords,
  importDocument,
  loadRecords,
  tagName,
  tagsFromRecord,
};
