export default {
  manifest: {
    id: 'scratchpad',
    version: '1.0.0',
    contractVersion: 1,
    kind: 'extension',
    implementation: 'experimental',
    name: 'Scratchpad',
    description: 'Keep a temporary note while moving between pages.',
    localization: {
      defaultLocale: 'en',
      translations: {
        'zh-CN': { name: '便签', description: '切换页面时保留临时笔记。' },
      },
    },
  },
  async create() {},
};
