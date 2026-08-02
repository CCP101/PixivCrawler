const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const { createTaskManager } = require('../task-manager');


class FakeProcess extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
  }
}

function crawlerInput(type = 'bookmark') {
  return {
    type,
    params: type === 'bookmark'
      ? { maxImages: 5, capacityMb: 100 }
      : { artistId: '42', capacityMb: 100 },
  };
}

function createFixture(options = {}) {
  const processes = [];
  const starts = [];
  const stops = [];
  const manager = createTaskManager({
    maxCrawlerTasks: options.maxCrawlerTasks ?? 3,
    maxLogLines: options.maxLogLines ?? 2000,
    idFactory: (() => {
      let id = 0;
      return () => `task-${++id}`;
    })(),
    now: (() => {
      let time = 1000;
      return () => ++time;
    })(),
    startProcess: (task) => {
      const process = new FakeProcess(processes.length + 10);
      processes.push(process);
      starts.push(task.id);
      return process;
    },
    stopProcessTree: async (process) => {
      stops.push(process.pid);
    },
  });
  return { manager, processes, starts, stops };
}

test('queues the fourth crawler until a slot opens', () => {
  const { manager, processes, starts } = createFixture();
  const ids = [1, 2, 3, 4].map(() => manager.createTask(crawlerInput()));

  assert.deepEqual(
    manager.snapshot().map((task) => task.state),
    ['running', 'running', 'running', 'queued'],
  );
  assert.deepEqual(starts, ids.slice(0, 3));
  assert.deepEqual(manager.getTask(ids[3]).progress, {
    current: 0,
    total: null,
    percent: 0,
    indeterminate: true,
    label: 'Waiting',
  });

  processes[0].emit('close', 0);

  assert.equal(manager.getTask(ids[0]).state, 'completed');
  assert.equal(manager.getTask(ids[3]).state, 'running');
  assert.deepEqual(starts, ids);
});

test('starts tag filters immediately outside crawler slots', () => {
  const { manager, starts } = createFixture();
  const crawlerIds = [1, 2, 3, 4].map(
    () => manager.createTask(crawlerInput()));
  const filterId = manager.createTask({
    type: 'filter-tag',
    params: { tag: 'cat' },
  });

  assert.equal(manager.getTask(crawlerIds[3]).state, 'queued');
  assert.equal(manager.getTask(filterId).state, 'running');
  assert.deepEqual(starts, [...crawlerIds.slice(0, 3), filterId]);
});

test('queues tag collection inside crawler slots', () => {
  const { manager, starts } = createFixture({ maxCrawlerTasks: 1 });
  const crawlerId = manager.createTask(crawlerInput());
  const collectId = manager.createTask({
    type: 'collect-tags',
    params: { sourceDir: 'D:\\images' },
  });

  assert.equal(manager.getTask(collectId).state, 'queued');
  assert.deepEqual(starts, [crawlerId]);
});

test('runs tag collection exclusively from other crawler tasks', () => {
  const { manager, processes, starts } = createFixture();
  const crawlerId = manager.createTask(crawlerInput());
  const collectId = manager.createTask({
    type: 'collect-tags',
    params: { sourceDir: 'D:\\images' },
  });
  const queuedCrawlerId = manager.createTask(crawlerInput('artist'));

  assert.equal(manager.getTask(crawlerId).state, 'running');
  assert.equal(manager.getTask(collectId).state, 'queued');
  assert.equal(manager.getTask(queuedCrawlerId).state, 'queued');
  assert.deepEqual(starts, [crawlerId]);

  processes[0].emit('close', 0);

  assert.equal(manager.getTask(collectId).state, 'running');
  assert.equal(manager.getTask(queuedCrawlerId).state, 'queued');
  assert.deepEqual(starts, [crawlerId, collectId]);

  processes[1].emit('close', 0);

  assert.equal(manager.getTask(queuedCrawlerId).state, 'running');
  assert.deepEqual(starts, [crawlerId, collectId, queuedCrawlerId]);
});

test('cancels a queued task without starting it', () => {
  const { manager, starts } = createFixture({ maxCrawlerTasks: 1 });
  const running = manager.createTask(crawlerInput());
  const queued = manager.createTask(crawlerInput('artist'));

  assert.equal(manager.cancelTask(queued), true);

  assert.equal(manager.getTask(running).state, 'running');
  assert.equal(manager.getTask(queued).state, 'cancelled');
  assert.deepEqual(starts, [running]);
});

test('stops a running task and starts the next queued crawler', async () => {
  const { manager, starts, stops } = createFixture({ maxCrawlerTasks: 1 });
  const running = manager.createTask(crawlerInput());
  const queued = manager.createTask(crawlerInput('artist'));

  assert.equal(await manager.stopTask(running), true);

  assert.equal(manager.getTask(running).state, 'stopped');
  assert.equal(manager.getTask(queued).state, 'running');
  assert.deepEqual(stops, [10]);
  assert.deepEqual(starts, [running, queued]);
});

test('marks a nonzero process exit as failed', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput());

  processes[0].emit('close', 2);

  assert.equal(manager.getTask(id).state, 'failed');
  assert.match(manager.getTask(id).error, /code 2/);
});

test('normalizes progress output and bounds per-task logs', () => {
  const { manager, processes } = createFixture({ maxLogLines: 3 });
  const id = manager.createTask(crawlerInput());

  processes[0].stdout.emit(
    'data',
    Buffer.from('line1\rline2\nline3\nline4\n', 'utf8'),
  );

  assert.deepEqual(manager.getTask(id).logs, ['line2', 'line3', 'line4']);
});

test('derives determinate progress from tqdm output', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput());

  processes[0].stderr.emit(
    'data',
    Buffer.from('downloading:  40%|####      | 2/5 [00:01<00:02]\r', 'utf8'),
  );

  assert.deepEqual(manager.getTask(id).progress, {
    current: 2,
    total: 5,
    percent: 40,
    indeterminate: false,
    label: 'downloading',
  });
});

test('parses long tqdm labels without regex backtracking', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput());
  const label = 'x'.repeat(100_000);

  processes[0].stderr.emit(
    'data',
    Buffer.from(`${label}: 40%|####      | 2/5 [00:01<00:02]\r`, 'utf8'),
  );

  assert.deepEqual(manager.getTask(id).progress, {
    current: 2,
    total: 5,
    percent: 40,
    indeterminate: false,
    label,
  });
});

test('derives collect-tags total and treats failed saves as processed', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask({
    type: 'collect-tags',
    params: { sourceDir: 'D:\\images' },
  });

  processes[0].stdout.emit(
    'data',
    Buffer.from('[INFO]: ===== collect tags for 10 local artworks =====\n'),
  );
  assert.equal(manager.getTask(id).progress.total, 10);
  assert.equal(manager.getTask(id).progress.current, 0);

  processes[0].stdout.emit(
    'data',
    Buffer.from('tag collection complete, saved 8/10 artworks\n'),
  );
  assert.deepEqual(manager.getTask(id).progress, {
    current: 10,
    total: 10,
    percent: 100,
    indeterminate: false,
    label: 'saved 8 artworks',
  });
});

test('keeps progress indeterminate until a reliable total is logged', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput('artist'));

  assert.equal(manager.getTask(id).progress.indeterminate, true);
  processes[0].stdout.emit(
    'data',
    Buffer.from('[INFO]: ===== collect user 42 complete =====\n'),
  );
  assert.equal(manager.getTask(id).progress.indeterminate, true);
});

test('marks completed tasks as 100 percent even without a known total', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput('artist'));

  processes[0].emit('close', 0);

  assert.deepEqual(manager.getTask(id).progress, {
    current: 1,
    total: 1,
    percent: 100,
    indeterminate: false,
    label: 'Completed',
  });
});

test('combines stdout chunks until a logical line is complete', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput());

  processes[0].stdout.emit('data', Buffer.from('download'));
  processes[0].stdout.emit('data', Buffer.from(' complete\nnext'));
  assert.deepEqual(manager.getTask(id).logs, ['download complete']);

  processes[0].emit('close', 0);
  assert.deepEqual(manager.getTask(id).logs, ['download complete', 'next']);
});

test('removes only terminal tasks', () => {
  const { manager, processes } = createFixture();
  const id = manager.createTask(crawlerInput());

  assert.equal(manager.removeTask(id), false);
  processes[0].emit('close', 0);
  assert.equal(manager.removeTask(id), true);
  assert.equal(manager.getTask(id), undefined);
});
