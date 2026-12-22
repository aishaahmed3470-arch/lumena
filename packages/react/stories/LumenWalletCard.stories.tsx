import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenWalletCard } from '../src/components/LumenWalletCard';

const noop = () => undefined;

const meta: Meta<typeof LumenWalletCard> = {
  title: 'Lumen/LumenWalletCard',
  component: LumenWalletCard,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    address: { control: 'text' },
    balance: { control: 'text' },
    network: {
      control: 'select',
      options: ['mainnet', 'testnet', 'futurenet', 'custom'],
    },
    variant: {
      control: 'select',
      options: ['default', 'gradient', 'outline'],
    },
    showCopyButton: { control: 'boolean' },
    onCopy: { action: 'copied' },
  },
};


type WalletCardStory = StoryObj<typeof LumenWalletCard>;

export const WalletCardDefault: WalletCardStory = {
  name: 'Default',
  args: {
    address: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
    balance: '1,250.00 XLM',
    network: 'testnet',
    variant: 'default',
    showCopyButton: true,
    onCopy: noop,
  },
};

export const WalletCardGradient: WalletCardStory = {
  name: 'Gradient',
  args: {
    ...WalletCardDefault.args,
    variant: 'gradient',
  },
};

export const WalletCardOutline: WalletCardStory = {
  name: 'Outline',
  args: {
    ...WalletCardDefault.args,
    variant: 'outline',
  },
};

export default meta;
