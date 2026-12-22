import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { fileURLToPath } from 'node:url';

// https://astro.build/config
export default defineConfig({
  site: 'https://lumen-docs.example.com',
  base: '/',
  outDir: './dist',
  publicDir: './public',
  srcDir: './src',
  integrations: [
    starlight({
      title: 'Lumen Documentation',
      description:
        'Cohesive, searchable documentation for the Lumen Stellar wallet platform.',
      social: {
        github: 'https://github.com/lumen/lumen',
      },
      editLink: {
        baseUrl: 'https://github.com/lumen/lumen/edit/main/docs/',
      },
      lastUpdated: true,
      pagination: true,
      // Search is enabled via the built-in Pagefind integration.
      pagefind: true,
      // Enable the table of contents and "on this page" navigation.
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 4 },
      // Sidebar / navigation configuration.
      sidebar: [
        {
          label: 'Documentation',
          items: [
            { label: 'Introduction', slug: 'index' },
            { label: 'Contributing', slug: 'contributing' },
            { label: 'CI', slug: 'ci' },
            { label: 'Security', slug: 'security' },
            { label: 'Troubleshooting', slug: 'troubleshooting' },
          ],
        },
        {
          label: 'Guides',
          items: [
            { label: 'Overview', slug: 'guides' },
            { label: 'Guides Index', autogenerate: { directory: 'guides' } },
          ],
        },
        {
          label: 'Architecture',
          items: [
            { label: 'Overview', slug: 'architecture' },
            { label: 'Architecture Index', autogenerate: { directory: 'architecture' } },
          ],
        },
        {
          label: 'Configuration',
          items: [
            { label: 'Policy Configuration', slug: 'policy-configuration' },
            { label: 'Production Key Management', slug: 'production-key-management' },
            { label: 'Webhooks', slug: 'webhooks' },
            { label: 'API Changelog', slug: 'api-changelog' },
          ],
        },
        {
          label: 'Migration',
          items: [
            { label: 'Migration v1', slug: 'migration-v1' },
          ],
        },
        {
          label: 'API Reference',
          items: [
            { label: 'Overview', slug: 'api' },
            {
              label: 'TypeDoc Reference',
              // TypeDoc output is generated into src/content/docs/api/typedoc
              // by `npm run docs:typedoc` (see typedoc.json) and is picked up
              // here via autogeneration.
              autogenerate: { directory: 'api/typedoc' },
            },
          ],
        },
        {
          label: 'Playground',
          items: [
            { label: 'Interactive Playground', slug: 'playground' },
          ],
        },
      ],
      // Expressive Code powers the syntax highlighting and the
      // interactive code sandbox blocks embedded in the docs.
      expressiveCode: {
        themes: ['github-dark', 'github-light'],
        styleOverrides: {
          borderRadius: '0.5rem',
          codeFontSize: '0.9rem',
        },
      },
      head: [
        {
          tag: 'meta',
          attrs: {
            name: 'viewport',
            content: 'width=device-width, initial-scale=1',
          },
        },
        {
          tag: 'meta',
          attrs: {
            name: 'generator',
            content: 'Astro Starlight',
          },
        },
        {
          // Render ```mermaid code blocks (architecture diagrams) client-side.
          tag: 'script',
          attrs: { type: 'module' },
          content: `
            import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
            const blocks = document.querySelectorAll('pre[data-language="mermaid"]');
            blocks.forEach((pre) => {
              const lines = pre.querySelectorAll('.ec-line');
              const source = lines.length
                ? Array.from(lines, (line) => line.textContent).join('\\n')
                : pre.textContent;
              const diagram = document.createElement('pre');
              diagram.className = 'mermaid';
              diagram.textContent = source;
              (pre.closest('.expressive-code') ?? pre).replaceWith(diagram);
            });
            if (blocks.length) {
              mermaid.initialize({ startOnLoad: false });
              await mermaid.run({ querySelector: 'pre.mermaid' });
            }
          `,
        },
      ],
    }),
  ],
  vite: {
    resolve: {
      alias: {
        // Reuse the shared playground patterns from examples/playground.
        '@playground': fileURLToPath(new URL('../examples/playground', import.meta.url)),
        '@components': fileURLToPath(new URL('./src/components', import.meta.url)),
        '@styles': fileURLToPath(new URL('./src/styles', import.meta.url)),
      },
    },
    server: {
      fs: {
        // Allow Vite to serve files from the sibling examples/playground directory.
        allow: [
          fileURLToPath(new URL('..', import.meta.url)),
        ],
      },
    },
  },
  markdown: {
    shikiConfig: {
      themes: {
        light: 'github-light',
        dark: 'github-dark',
      },
      wrap: true,
    },
  },
});