import type { Preview } from '@storybook/react';
import '../src/theme/theme.css';

const preview: Preview = {
  parameters: {
    // Fail a11y checks (axe) instead of only reporting them.
    a11y: { test: 'error' },
    controls: { matchers: { color: /(background|color)$/i } },
  },
};

export default preview;
