const crypto = require('node:crypto');


const TERMINAL_STATES = new Set([
  'completed',
  'failed',
  'stopped',
  'cancelled',
]);

function parseTqdmProgress(line) {
  const colonIndex = line.indexOf(':');
  const barIndex = line.lastIndexOf('|');
  if (colonIndex < 0 || barIndex < 0) {
    return null;
  }
  const label = line.slice(0, colonIndex).trim();
  const counts = line.slice(barIndex + 1).trimStart().match(
    /^(\d+)\/(\d+)(?:\s|\[|$)/,
  );
  if (!label || !counts) {
    return null;
  }
  return {
    current: Number(counts[1]),
    total: Number(counts[2]),
    label,
  };
}

function createTaskManager({
  startProcess,
  stopProcessTree,
  maxCrawlerTasks = 3,
  maxLogLines = 2000,
  idFactory = () => crypto.randomUUID(),
  now = () => Date.now(),
  onChange = () => {},
  onLog = () => {},
}) {
  const tasks = new Map();
  const crawlerQueue = [];

  function initialProgress(state = 'queued') {
    return {
      current: 0,
      total: null,
      percent: 0,
      indeterminate: true,
      label: state === 'queued' ? 'Waiting' : 'Starting',
    };
  }

  function setProgress(task, current, total, label) {
    const validTotal = Number.isFinite(total) && total > 0 ? total : null;
    const validCurrent = Number.isFinite(current) && current >= 0
      ? current
      : 0;
    task.progress = {
      current: validTotal ? Math.min(validCurrent, validTotal) : validCurrent,
      total: validTotal,
      percent: validTotal
        ? Math.min(100, Math.round((validCurrent / validTotal) * 100))
        : 0,
      indeterminate: !validTotal,
      label,
    };
  }

  function updateProgressFromLine(task, line) {
    // tqdm writes progress to stderr using carriage returns. appendLog turns
    // those refreshes into logical lines before they reach this parser.
    const tqdm = parseTqdmProgress(line);
    if (tqdm) {
      setProgress(task, tqdm.current, tqdm.total, tqdm.label);
      return;
    }

    const tagStart = line.match(/collect tags for (\d+) local artworks/i);
    if (tagStart) {
      setProgress(task, 0, Number(tagStart[1]), 'collecting tags');
      return;
    }

    const tagComplete = line.match(
      /tag collection complete(?:, saved|:)?\s*(\d+)\/(\d+)/i,
    );
    if (tagComplete) {
      // The first value is successfully saved; all artworks represented by
      // the denominator have nevertheless been processed.
      setProgress(
        task,
        Number(tagComplete[2]),
        Number(tagComplete[2]),
        `saved ${tagComplete[1]} artworks`,
      );
      return;
    }

    const totalImages = line.match(/total images:\s*(\d+)/i);
    if (totalImages) {
      setProgress(task, 0, Number(totalImages[1]), 'downloading');
      return;
    }

    const downloadable = line.match(/downloadable artworks:\s*(\d+)/i);
    if (downloadable) {
      setProgress(task, 0, Number(downloadable[1]), 'collecting urls');
    }
  }

  function isCrawler(task) {
    return ['bookmark', 'artist', 'collect-tags'].includes(task.type);
  }

  function publicTask(task) {
    if (!task) {
      return undefined;
    }
    return {
      id: task.id,
      type: task.type,
      params: { ...task.params },
      state: task.state,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      logs: [...task.logs],
      progress: { ...task.progress },
      result: task.result,
      error: task.error,
    };
  }

  function snapshot() {
    return [...tasks.values()].map(publicTask);
  }

  function notify() {
    onChange(snapshot());
  }

  function storeLines(task, lines, stream) {
    if (!lines.length) {
      return;
    }
    task.logs.push(...lines);
    for (const line of lines) {
      updateProgressFromLine(task, line);
    }
    if (task.logs.length > maxLogLines) {
      task.logs.splice(0, task.logs.length - maxLogLines);
    }
    const summary = [...lines].reverse().find(
      (line) => line.startsWith('matched ')
        || line.startsWith('task complete')
        || line.startsWith('tag collection complete'),
    );
    if (summary) {
      task.result = summary;
    }
    onLog({ taskId: task.id, stream, lines });
    notify();
  }

  function appendLog(task, chunk, stream) {
    const combined = task.outputBuffers[stream]
      + String(chunk).replaceAll('\r', '\n');
    const parts = combined.split('\n');
    task.outputBuffers[stream] = parts.pop();
    storeLines(
      task,
      parts.map((line) => line.trimEnd()).filter(Boolean),
      stream,
    );
  }

  function flushLogs(task) {
    for (const stream of ['stdout', 'stderr']) {
      const line = task.outputBuffers[stream].trimEnd();
      task.outputBuffers[stream] = '';
      if (line) {
        storeLines(task, [line], stream);
      }
    }
  }

  function crawlerSlots(task) {
    // A TAG backfill already has internal concurrency and can run for hours.
    // Give it the whole crawler budget so downloads cannot amplify its rate.
    return task.type === 'collect-tags' ? maxCrawlerTasks : 1;
  }

  function usedCrawlerSlots() {
    return [...tasks.values()]
      .filter((task) => isCrawler(task) && task.state === 'running')
      .reduce((total, task) => total + crawlerSlots(task), 0);
  }

  function finishTask(task, state, error) {
    if (TERMINAL_STATES.has(task.state)) {
      return;
    }
    flushLogs(task);
    task.state = state;
    task.error = error || '';
    task.endedAt = now();
    task.process = null;
    if (state === 'completed') {
      const total = task.progress.total || 1;
      setProgress(task, total, total, 'Completed');
    }
    notify();
    schedule();
  }

  function attachProcess(task, process) {
    process.stdout?.on('data', (chunk) => appendLog(task, chunk, 'stdout'));
    process.stderr?.on('data', (chunk) => appendLog(task, chunk, 'stderr'));
    process.on('error', (error) => {
      finishTask(task, 'failed', error.message);
    });
    process.on('close', (code) => {
      if (task.stopRequested) {
        finishTask(task, 'stopped');
      } else if (code === 0) {
        finishTask(task, 'completed');
      } else {
        finishTask(task, 'failed', `Process exited with code ${code}`);
      }
    });
  }

  function startTask(task) {
    task.state = 'running';
    task.startedAt = now();
    task.progress = initialProgress('running');
    notify();
    try {
      task.process = startProcess(publicTask(task));
      attachProcess(task, task.process);
    } catch (error) {
      finishTask(task, 'failed', error.message);
    }
  }

  function schedule() {
    while (crawlerQueue.length) {
      const taskId = crawlerQueue[0];
      const task = tasks.get(taskId);
      if (task?.state !== 'queued') {
        crawlerQueue.shift();
        continue;
      }
      if (usedCrawlerSlots() + crawlerSlots(task) > maxCrawlerTasks) {
        break;
      }
      crawlerQueue.shift();
      startTask(task);
    }
  }

  function createTask(input) {
    if (![
      'bookmark',
      'artist',
      'filter-tag',
      'collect-tags',
    ].includes(input.type)) {
      throw new Error(`Unsupported task type: ${input.type}`);
    }
    const task = {
      id: idFactory(),
      type: input.type,
      params: { ...(input.params || {}) },
      state: 'queued',
      createdAt: now(),
      startedAt: null,
      endedAt: null,
      logs: [],
      result: '',
      error: '',
      process: null,
      stopRequested: false,
      outputBuffers: {
        stdout: '',
        stderr: '',
      },
      progress: initialProgress(),
    };
    tasks.set(task.id, task);
    notify();

    if (isCrawler(task)) {
      crawlerQueue.push(task.id);
      schedule();
    } else {
      startTask(task);
    }
    return task.id;
  }

  function cancelTask(taskId) {
    const task = tasks.get(taskId);
    if (!task || task.state !== 'queued') {
      return false;
    }
    finishTask(task, 'cancelled');
    return true;
  }

  async function stopTask(taskId) {
    const task = tasks.get(taskId);
    if (!task || task.state !== 'running') {
      return false;
    }
    task.stopRequested = true;
    try {
      await stopProcessTree(task.process);
      finishTask(task, 'stopped');
      return true;
    } catch (error) {
      finishTask(task, 'failed', `Failed to stop process: ${error.message}`);
      return false;
    }
  }

  function removeTask(taskId) {
    const task = tasks.get(taskId);
    if (!task || !TERMINAL_STATES.has(task.state)) {
      return false;
    }
    tasks.delete(taskId);
    notify();
    return true;
  }

  async function shutdown() {
    for (const task of tasks.values()) {
      if (task.state === 'queued') {
        finishTask(task, 'cancelled');
      }
    }
    await Promise.all(
      [...tasks.values()]
        .filter((task) => task.state === 'running')
        .map((task) => stopTask(task.id)),
    );
  }

  return {
    cancelTask,
    createTask,
    getTask: (taskId) => publicTask(tasks.get(taskId)),
    removeTask,
    shutdown,
    snapshot,
    stopTask,
  };
}

module.exports = {
  createTaskManager,
};
