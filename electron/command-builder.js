const fs = require('node:fs');
const path = require('node:path');


function requireText(value, label) {
  if (!String(value ?? '').trim()) {
    throw new Error(`${label} is required`);
  }
}

function requirePositiveInteger(value, label) {
  if (!Number.isInteger(Number(value)) || Number(value) <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
}

function validateTaskInput(task, runtimeSettings) {
  if (!task || ![
    'bookmark',
    'artist',
    'filter-tag',
    'collect-tags',
  ].includes(task.type)) {
    throw new Error('Unsupported task type');
  }
  requireText(runtimeSettings.pythonCommand, 'Python command');
  requireText(runtimeSettings.metadataDb, 'TAG metadata database');

  if (task.type === 'filter-tag') {
    requireText(task.params.tag, 'TAG');
    requireText(task.params.sourceDir, 'Source directory');
    requireText(task.params.outputDir, 'Output directory');
    if (!fs.existsSync(task.params.sourceDir)
        || !fs.statSync(task.params.sourceDir).isDirectory()) {
      throw new Error('Source directory does not exist');
    }
    const tagsJson = task.params.tagsJson
      || path.join(task.params.sourceDir, 'tags.json');
    if (!fs.existsSync(tagsJson)
        && !fs.existsSync(runtimeSettings.metadataDb)) {
      throw new Error(
        `TAG metadata does not exist: ${tagsJson} or ${runtimeSettings.metadataDb}`,
      );
    }
    return;
  }

  if (task.type === 'collect-tags') {
    requireText(task.params.sourceDir, 'Source directory');
    if (!fs.existsSync(task.params.sourceDir)
        || !fs.statSync(task.params.sourceDir).isDirectory()) {
      throw new Error('Source directory does not exist');
    }
    requireText(runtimeSettings.userId, 'Pixiv user ID');
    requireText(runtimeSettings.cookie, 'Cookie');
    return;
  }

  requireText(runtimeSettings.userId, 'Pixiv user ID');
  requireText(runtimeSettings.cookie, 'Cookie');
  requireText(runtimeSettings.storePath, 'Image storage directory');
  requirePositiveInteger(task.params.capacityMb, 'Traffic capacity');

  if (task.type === 'bookmark') {
    requirePositiveInteger(task.params.maxImages, 'Maximum image count');
  } else {
    requireText(task.params.artistId, 'Artist ID');
  }
}

function appendFilterArguments(args, task, runtimeSettings) {
  args.push(
    task.params.tag,
    '--source-dir', task.params.sourceDir,
    '--output-dir', task.params.outputDir,
  );
  if (task.params.tagsJson) {
    args.push('--tags-json', task.params.tagsJson);
  }
  args.push('--metadata-db', runtimeSettings.metadataDb);
  if (task.params.partial) {
    args.push('--partial');
  }
  if (task.params.caseSensitive) {
    args.push('--case-sensitive');
  }
  if (task.params.dryRun) {
    args.push('--dry-run');
  }
}

function appendCollectTagsArguments(args, task, runtimeSettings) {
  args.push(
    '--source-dir', task.params.sourceDir,
    '--user-id', runtimeSettings.userId,
    '--metadata-db', runtimeSettings.metadataDb,
  );
  if (runtimeSettings.proxy) {
    args.push('--proxy', runtimeSettings.proxy);
  }
}

function appendCrawlerArguments(args, task, runtimeSettings) {
  args.push(
    '--user-id', runtimeSettings.userId,
    '--store-path', runtimeSettings.storePath,
    '--capacity-mb', String(task.params.capacityMb),
    '--metadata-db', runtimeSettings.metadataDb,
  );
  if (runtimeSettings.proxy) {
    args.push('--proxy', runtimeSettings.proxy);
  }
  if (task.type === 'bookmark') {
    args.push('--max-images', String(task.params.maxImages));
  } else {
    args.push('--artist-id', task.params.artistId);
  }
}

function buildLaunch(task, runtimeSettings, repoRoot) {
  validateTaskInput(task, runtimeSettings);
  const env = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
  };
  const args = [
    '-u',
    path.join(repoRoot, 'pixiv_crawler', 'cli.py'),
    task.type,
  ];

  if (task.type === 'filter-tag') {
    delete env.PIXIV_COOKIE;
    appendFilterArguments(args, task, runtimeSettings);
  } else if (task.type === 'collect-tags') {
    env.PIXIV_COOKIE = runtimeSettings.cookie;
    appendCollectTagsArguments(args, task, runtimeSettings);
  } else {
    env.PIXIV_COOKIE = runtimeSettings.cookie;
    appendCrawlerArguments(args, task, runtimeSettings);
  }

  return {
    command: runtimeSettings.pythonCommand,
    args,
    cwd: repoRoot,
    env,
  };
}

module.exports = {
  buildLaunch,
  validateTaskInput,
};
