module.exports = function (api) {
  // Expo inlines EXPO_PUBLIC_* at transform time. The cache key must include the
  // variant, otherwise a Preview bundle can be reused for Dev.
  api.cache.using(
    () =>
      `${process.env.ANYCHESS_VARIANT ?? ''}|${process.env.EXPO_PUBLIC_APP_CLIENT ?? ''}|${process.env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? ''}`,
  );
  return {
    presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]],
  };
};
