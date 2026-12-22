import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenNetworkBar } from '../src/components/LumenNetworkBar';
import { LumenProvider } from '../src/context';
import type { LumenProviderProps } from '../src/context';

// Minimal stand-in client: the network bar only reads network state from context.
const client = {} as LumenProviderProps['client'];

const meta: Meta<typeof LumenNetworkBar> = {
  title: 'Lumen/LumenNetworkBar',
  component: LumenNetworkBar,
  tags: ['autodocs'],
  decorators: [
    (Story) => (
      <LumenProvider client={client} network="testnet" supportedNetworks={['testnet', 'mainnet']}>
        <Story />
      </LumenProvider>
    ),
  ],
};

export default meta;

type Story = StoryObj<typeof LumenNetworkBar>;

export const Default: Story = {
  args: { pingInterval: 15_000 },
};

export const Unreachable: Story = {
  name: 'Error (unreachable endpoint)',
  args: { pingInterval: 5_000, pingUrls: { testnet: 'http://127.0.0.1:9/unreachable' } },
};
