import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenToast, LumenToastProvider, useToast } from '../src/components/LumenToast';

const meta: Meta<typeof LumenToast> = {
  title: 'Lumen/LumenToast',
  component: LumenToast,
  tags: ['autodocs'],
  argTypes: {
    status: { control: 'select', options: ['info', 'success', 'warning', 'error', 'loading'] },
    onDismiss: { action: 'dismissed' },
  },
  args: { duration: 0 },
};

export default meta;

type Story = StoryObj<typeof LumenToast>;

export const Info: Story = { args: { message: 'Wallet connected', status: 'info' } };

export const Loading: Story = {
  args: { message: 'Signing transaction…', status: 'loading', lifecycleEvent: 'signing' },
};

export const Success: Story = {
  args: { message: 'Transaction confirmed', status: 'success', lifecycleEvent: 'confirmed' },
};

export const ErrorState: Story = {
  args: {
    message: 'Transaction failed',
    status: 'error',
    lifecycleEvent: 'failed',
    actions: [{ label: 'Retry', onClick: () => undefined }],
  },
};

function ProviderDemo(): React.ReactElement {
  const { addToast } = useToast();
  return (
    <button type="button" onClick={() => addToast({ message: 'Hello from the provider', status: 'info' })}>
      Show toast
    </button>
  );
}

export const WithProvider: Story = {
  render: () => (
    <LumenToastProvider>
      <ProviderDemo />
    </LumenToastProvider>
  ),
};
