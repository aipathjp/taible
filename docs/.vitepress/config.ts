import { defineConfig } from 'vitepress';

const guidePages = ['index.md', 'USAGE.md', 'ARCHITECTURE.md', 'PERFORMANCE.md'];
const packageNames = ['core', 'formula', 'react', 'io', 'data', 'collab', 'ai', 'mcp'];
const packagePages = packageNames.map(name => name + '.md');
const pages = new Set([...guidePages, ...packagePages.map(page => 'packages/' + page)]);
const packages = {
  text: 'Packages',
  items: packageNames.map(name => ({ text: '@ai-path/tb-' + name, link: '/packages/' + name })),
};

export default defineConfig({
  title: 'Taible',
  description: 'A data grid and spreadsheet engine for React and Next.js, released under GPL-3.0-only.',
  lastUpdated: true,
  // Only explicitly listed guides and package pages belong to the site.
  // Exclude other paths at discovery time, including nested directories.
  srcExclude: [
    `!(${guidePages.join('|')}|packages)`,
    `packages/!(${packagePages.join('|')})`,
    '*/*/*',
  ],
  vite: { publicDir: false },
  transformPageData(page) {
    if (!pages.has(page.relativePath)) throw new Error('Unlisted documentation page');
  },
  themeConfig: {
    nav: [
      { text: 'Home', link: '/' },
      { text: 'Usage', link: '/USAGE' },
      { text: 'Architecture', link: '/ARCHITECTURE' },
      { text: 'Performance', link: '/PERFORMANCE' },
      packages,
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Overview', link: '/' },
          { text: 'Usage', link: '/USAGE' },
          { text: 'Architecture', link: '/ARCHITECTURE' },
          { text: 'Performance', link: '/PERFORMANCE' },
        ],
      },
      packages,
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/aipathjp/taible' }],
  },
});
