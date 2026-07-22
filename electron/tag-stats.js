const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');


function isPathInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === ''
    || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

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

async function loadTagStats(sourceDirectory) {
  if (typeof sourceDirectory !== 'string' || !sourceDirectory.trim()) {
    throw new Error('Image storage directory is required');
  }
  const requestedDirectory = path.resolve(sourceDirectory.trim());
  let directory;
  try {
    directory = await fs.realpath(requestedDirectory);
    const stat = await fs.stat(directory);
    if (!stat.isDirectory()) {
      throw new Error('not a directory');
    }
  } catch (error) {
    throw new Error(`Image storage directory is unavailable: ${requestedDirectory}`, {
      cause: error,
    });
  }

  const requestedFile = path.join(directory, 'tags.json');
  let file;
  try {
    file = await fs.realpath(requestedFile);
  } catch (error) {
    throw new Error(`tags.json does not exist: ${requestedFile}`, { cause: error });
  }
  if (!isPathInside(directory, file)) {
    throw new Error('tags.json must be located inside the selected directory');
  }

  let document;
  try {
    document = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`tags.json contains invalid JSON: ${file}`, { cause: error });
    }
    throw error;
  }
  const imageCounts = new Map();
  const imagePattern = /^(\d+)_p\d+\.(?:jpe?g|png|gif|webp)$/i;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const match = imagePattern.exec(entry.name);
    if (match) {
      imageCounts.set(match[1], (imageCounts.get(match[1]) ?? 0) + 1);
    }
  }
  return {
    sourceDirectory: directory,
    sourcePath: file,
    ...calculateTagStats(document, imageCounts),
  };
}

async function loadTagImages(sourceDirectory, requestedTag) {
  const tag = tagName(requestedTag);
  if (!tag) {
    throw new Error('TAG is required');
  }

  const stats = await loadTagStats(sourceDirectory);
  let document;
  try {
    document = JSON.parse(await fs.readFile(stats.sourcePath, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`tags.json contains invalid JSON: ${stats.sourcePath}`, {
        cause: error,
      });
    }
    throw error;
  }

  const artworkIds = new Set(
    artworkRecords(document)
      .filter((record) => record.tags.includes(tag))
      .map((record) => String(record.id)),
  );
  const imagePattern = /^(\d+)_p\d+\.(?:jpe?g|png|gif|webp)$/i;
  const images = [];
  for (const entry of await fs.readdir(stats.sourceDirectory, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const match = imagePattern.exec(entry.name);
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
