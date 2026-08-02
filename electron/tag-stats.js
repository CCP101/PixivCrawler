const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  artworkRecords,
  importDocument,
  loadRecords,
  tagName,
} = require('./tag-metadata-store');


const IMAGE_PATTERN = /^(\d+)_p\d+\.(?:jpe?g|png|gif|webp)$/i;


function calculateTagStats(document, imageCounts = new Map()) {
  const records = artworkRecords(document);
  const counts = new Map();
  for (const { id, tags } of records) {
    const imageCount = imageCounts.get(String(id)) ?? 0;
    for (const tag of tags) {
      const current = counts.get(tag) ?? { count: 0, artworkCount: 0 };
      current.count += imageCount;
      current.artworkCount += 1;
      counts.set(tag, current);
    }
  }
  const stats = [...counts.entries()]
    .map(([tag, countsForTag]) => ({ tag, ...countsForTag }))
    .sort((left, right) => right.count - left.count
      || right.artworkCount - left.artworkCount
      || left.tag.localeCompare(right.tag, 'zh-Hans-CN'));
  return {
    totalArtworks: records.length,
    totalImages: records.reduce(
      (total, record) => total + (imageCounts.get(String(record.id)) ?? 0),
      0,
    ),
    totalTags: stats.length,
    stats,
  };
}

async function resolveSourceDirectory(sourceDirectory) {
  const value = typeof sourceDirectory === 'string'
    ? sourceDirectory.trim()
    : '';
  if (!value) {
    throw new Error('Image storage directory is required');
  }
  const requestedDirectory = path.resolve(value);
  try {
    const directory = await fs.realpath(requestedDirectory);
    const stat = await fs.stat(directory);
    if (!stat.isDirectory()) {
      throw new Error('not a directory');
    }
    return directory;
  } catch (error) {
    throw new Error(`Image storage directory is unavailable: ${requestedDirectory}`, {
      cause: error,
    });
  }
}

async function countLocalImages(directory) {
  const imageCounts = new Map();
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const match = IMAGE_PATTERN.exec(entry.name);
    if (match) {
      imageCounts.set(match[1], (imageCounts.get(match[1]) ?? 0) + 1);
    }
  }
  return imageCounts;
}

async function loadLegacyDocument(directory) {
  const requestedFile = path.join(directory, 'tags.json');
  let file = null;
  try {
    file = await fs.realpath(requestedFile);
    return {
      file,
      document: JSON.parse(await fs.readFile(file, 'utf8')),
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`tags.json contains invalid JSON: ${file}`, { cause: error });
    }
    if (error.code !== 'ENOENT') {
      throw error;
    }
    return { file: null, document: null };
  }
}

function loadStatsRecords(metadataDb, imageCounts, legacyDocument) {
  if (metadataDb) {
    return loadRecords(metadataDb, imageCounts.keys());
  }
  if (legacyDocument) {
    return artworkRecords(legacyDocument);
  }
  return null;
}

async function loadTagStats(sourceDirectory, metadataDb) {
  const directory = await resolveSourceDirectory(sourceDirectory);
  const imageCounts = await countLocalImages(directory);
  const legacy = await loadLegacyDocument(directory);
  const { file, document: legacyDocument } = legacy;
  if (legacyDocument && metadataDb) {
    importDocument(metadataDb, legacyDocument, file);
  }
  const records = loadStatsRecords(metadataDb, imageCounts, legacyDocument);
  if (records === null) {
    throw new Error(`tags.json does not exist: ${path.join(directory, 'tags.json')}`);
  }
  const document = { artworks: Object.fromEntries(
    records.map((record) => [record.id, record.tags]),
  ) };
  const sourcePath = metadataDb && records.length
    ? path.resolve(metadataDb)
    : file;
  return {
    sourceDirectory: directory,
    sourcePath,
    metadataDb: metadataDb ? path.resolve(metadataDb) : null,
    ...calculateTagStats(document, imageCounts),
  };
}

async function loadTagImages(sourceDirectory, requestedTag, metadataDb) {
  const tag = tagName(requestedTag);
  if (!tag) {
    throw new Error('TAG is required');
  }

  const stats = await loadTagStats(sourceDirectory, metadataDb);
  const localIds = new Set();
  for (const entry of await fs.readdir(stats.sourceDirectory, { withFileTypes: true })) {
    const match = entry.isFile() ? IMAGE_PATTERN.exec(entry.name) : null;
    if (match) {
      localIds.add(match[1]);
    }
  }
  const records = metadataDb
    ? loadRecords(metadataDb, localIds)
    : artworkRecords(JSON.parse(await fs.readFile(stats.sourcePath, 'utf8')));

  const artworkIds = new Set(
    records
      .filter((record) => record.tags.includes(tag))
      .map((record) => String(record.id)),
  );
  const images = [];
  for (const entry of await fs.readdir(stats.sourceDirectory, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const match = IMAGE_PATTERN.exec(entry.name);
    if (!match || !artworkIds.has(match[1])) {
      continue;
    }
    const filePath = path.join(stats.sourceDirectory, entry.name);
    images.push({
      name: entry.name,
      path: filePath,
      previewUrl: pathToFileURL(filePath).href,
    });
  }
  images.sort((left, right) => left.name.localeCompare(
    right.name,
    undefined,
    { numeric: true, sensitivity: 'base' },
  ));
  return {
    sourceDirectory: stats.sourceDirectory,
    tag,
    artworkCount: artworkIds.size,
    imageCount: images.length,
    images,
  };
}

module.exports = { calculateTagStats, loadTagImages, loadTagStats };
