import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenErrorBoundary } from '../src/components/LumenErrorBoundary';

function Thrower(): React.ReactElement {
  throw new Error('Simulated render failure');
}

const meta: Meta<typeof LumenErrorBoundary> = {
  title: 'Lumen/LumenErrorBoundary',
  component: LumenErrorBoundary,
  tags: ['autodocs'],
  argTypes: { onError: { action: 'error' } },
};

export default meta;

type Story = StoryObj<typeof LumenErrorBoundary>;

export const Healthy: Story = {
  args: { children: <p>Everything rendered fine.</p> },
};

export const DefaultFallback: Story = {
  name: 'Error (default fallback)',
  args: { children: <Thrower />, diagnosticsContext: { story: 'DefaultFallback' } },
};

export const CustomFallback: Story = {
  name: 'Error (custom fallback)',
  args: {
    children: <Thrower />,
    fallback: ({ error, resetErrorBoundary }) => (
      <div role="alert">
        <p>Custom fallback: {error.message}</p>
        <button type="button" onClick={resetErrorBoundary}>
          Retry
        </button>
      </div>
    ),
  },
};
