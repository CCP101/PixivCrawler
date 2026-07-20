const assert = require('node:assert/strict');
const test = require('node:test');

const {
  DEFAULT_RENDER_LIMIT,
  buildVisibleGroups,
} = require('../renderer/similar-images-view');


test('limits initial similar image DOM entries across groups', () => {
  const groups = [
    { id: 1, images: Array.from({ length: 80 }, (_, index) => `a-${index}`) },
    { id: 2, images: Array.from({ length: 80 }, (_, index) => `b-${index}`) },
  ];

  const visible = buildVisibleGroups(groups);

  assert.equal(DEFAULT_RENDER_LIMIT, 120);
  assert.equal(visible.totalImageCount, 160);
  assert.equal(visible.visibleImageCount, 120);
  assert.equal(visible.hiddenImageCount, 40);
  assert.equal(visible.visibleGroups.length, 2);
  assert.equal(visible.visibleGroups[0].images.length, 80);
  assert.equal(visible.visibleGroups[1].images.length, 40);
  assert.equal(visible.visibleGroups[1].images[39].imageIndex, 39);
});

test('preserves original group and image indexes for file actions', () => {
  const groups = [
    { id: 1, images: ['a', 'b'] },
    { id: 2, images: ['c', 'd'] },
  ];

  const visible = buildVisibleGroups(groups, 3);

  assert.deepEqual(
    visible.visibleGroups.map((entry) => ({
      groupIndex: entry.groupIndex,
      images: entry.images,
    })),
    [
      {
        groupIndex: 0,
        images: [
          { image: 'a', imageIndex: 0 },
          { image: 'b', imageIndex: 1 },
        ],
      },
      {
        groupIndex: 1,
        images: [{ image: 'c', imageIndex: 0 }],
      },
    ],
  );
});
