import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenConnectModal } from '../src/components/LumenConnectModal';

const noop = () => undefined;

const meta: Meta<typeof LumenConnectModal> = {
  title: 'Lumen/LumenConnectModal',
  component: LumenConnectModal,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    open: { control: 'boolean' },
    title: { control: 'text' },
    description: { control: 'text' },
    wallets: { control: 'object' },
    onClose: { action: 'closed' },
    onConnect: { action: 'connected' },
  },
};

export const ConnectModalOpen: StoryObj<typeof LumenConnectModal> = {
  name: 'Open',
  args: {
    open: true,
    title: 'Connect a Wallet',
    description: 'Choose a wallet to connect to Lumen.',
    wallets: [
      { id: 'freighter', name: 'Freighter', icon: undefined },
      { id: 'xbull', name: 'xBull', icon: undefined },
      { id: 'albedo', name: 'Albedo', icon: undefined },
    ],
    onClose: noop,
    onConnect: noop,
  },
};

export const ConnectModalClosed: StoryObj<typeof LumenConnectModal> = {
  name: 'Closed',
  args: {
    ...ConnectModalOpen.args,
    open: false,
  },
};

export default meta;
