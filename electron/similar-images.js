const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');


const PROGRESS_PREFIX = '[SIMILAR_IMAGES_PROGRESS] ';


function normalizeScanInput(input) {
  const sourceDir = typeof input === 'string'
    ? input
    : input?.sourceDir;
  const threshold = Number(
    typeof input === 'string' ? 6 : input?.threshold ?? 6,
  );
  if (!String(sourceDir ?? '').trim()) {
    throw new Error('Image directory is required');
  }
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 64) {
    throw new Error('Similarity threshold must be an integer between 0 and 64');
  }
  return {
    sourceDir: String(sourceDir).trim(),
    threshold,
    recursive: Boolean(typeof input === 'string' ? false : input?.recursive),
  };
}

async function resolveImageDirectory(sourceDir) {
  const requested = path.resolve(sourceDir);
  let resolved;
  try {
    resolved = await fs.realpath(requested);
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) {
      throw new Error('not a directory');
    }
  } catch (error) {
    throw new Error(`Image directory is unavailable: ${requested}`, {
      cause: error,
    });
  }
  return resolved;
}

function decorateSimilarImagesResult(result) {
  return {
    ...result,
    groups: (result.groups || []).map((group) => ({
      ...group,
      images: (group.images || []).map((image) => ({
        ...image,
        previewUrl: pathToFileURL(image.path).href,
      })),
    })),
  };
}

function handleProgressLine(line, onProgress) {
  if (!line.startsWith(PROGRESS_PREFIX)) {
    return false;
  }
  try {
    onProgress(JSON.parse(line.slice(PROGRESS_PREFIX.length)));
  } catch {
    return false;
  }
  return true;
}

function runPythonJson(command, args, options, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    let stderrBuffer = '';
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderrBuffer += String(chunk).replaceAll('\r', '\n');
      const lines = stderrBuffer.split('\n');
      stderrBuffer = lines.pop();
      for (const line of lines) {
        if (!handleProgressLine(line, onProgress)) {
          stderr += `${line}\n`;
        }
      }
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (stderrBuffer && !handleProgressLine(stderrBuffer, onProgress)) {
        stderr += stderrBuffer;
      }
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Python exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(new Error(`Failed to parse similar image scan output: ${error.message}`));
      }
    });
  });
}

async function scanSimilarImages(input, runtimeSettings, repoRoot,
                                 options = {}) {
  const runner = options.runner || runPythonJson;
  const onProgress = options.onProgress || (() => {});
  const scanInput = normalizeScanInput(input);
  const sourceDir = await resolveImageDirectory(scanInput.sourceDir);
  if (!String(runtimeSettings.pythonCommand ?? '').trim()) {
    throw new Error('Python command is required');
  }

  const args = [
    '-u',
    path.join(repoRoot, 'pixiv_crawler', 'cli.py'),
    'similar-images',
    '--source-dir',
    sourceDir,
    '--threshold',
    String(scanInput.threshold),
  ];
  if (scanInput.recursive) {
    args.push('--recursive');
  }

  const result = await runner(runtimeSettings.pythonCommand, args, {
    cwd: repoRoot,
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONUNBUFFERED: '1',
    },
    windowsHide: true,
  }, onProgress);
  onProgress({
    phase: 'completed',
    current: 1,
    total: 1,
    label: '扫描完成',
  });
  return decorateSimilarImagesResult(result);
}

module.exports = {
  decorateSimilarImagesResult,
  handleProgressLine,
  normalizeScanInput,
  runPythonJson,
  scanSimilarImages,
};
