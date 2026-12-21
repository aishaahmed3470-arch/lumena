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
            { label: 'Environment variables', slug: 'environment-variables' },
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