(function exposeSimilarImagesView(globalScope) {
  const DEFAULT_RENDER_LIMIT = 120;

  function buildVisibleGroups(groups, requestedLimit = DEFAULT_RENDER_LIMIT) {
    const safeGroups = Array.isArray(groups) ? groups : [];
    const totalImageCount = safeGroups.reduce(
      (total, group) => total + (
        Array.isArray(group?.images) ? group.images.length : 0
      ),
      0,
    );
    const limit = Number.isFinite(Number(requestedLimit))
      ? Math.max(0, Math.floor(Number(requestedLimit)))
      : DEFAULT_RENDER_LIMIT;
    let remaining = Math.min(limit, totalImageCount);
    const visibleGroups = [];

    safeGroups.forEach((group, groupIndex) => {
      if (remaining <= 0 || !Array.isArray(group?.images)) {
        return;
      }
      const visibleCount = Math.min(group.images.length, remaining);
      if (visibleCount <= 0) {
        return;
      }
      visibleGroups.push({
        group,
        groupIndex,
        images: group.images.slice(0, visibleCount).map((image, imageIndex) => ({
          image,
          imageIndex,
        })),
        hiddenImageCount: group.images.length - visibleCount,
      });
      remaining -= visibleCount;
    });

    const visibleImageCount = Math.min(limit, totalImageCount);
    return {
      hiddenImageCount: totalImageCount - visibleImageCount,
      totalImageCount,
      visibleGroups,
      visibleImageCount,
    };
  }

  const api = {
    DEFAULT_RENDER_LIMIT,
    buildVisibleGroups,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalScope.similarImagesView = api;
  }
}(globalThis));
