import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenBalance } from '../src/components/LumenBalance';

const meta: Meta<typeof LumenBalance> = {
  title: 'Lumen/LumenBalance',
  component: LumenBalance,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    amount: { control: 'text' },
    symbol: { control: 'text' },
    decimals: { control: { type: 'number', min: 0, max: 8 } },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    showSymbol: { control: 'boolean' },
    loading: { control: 'boolean' },
  },
};

export const BalanceDefault: StoryObj<typeof LumenBalance> = {
  name: 'Default',
  args: {
    amount: '1250.5',
    symbol: 'XLM',
    decimals: 2,
    size: 'md',
    showSymbol: true,
    loading: false,
  },
};

export const BalanceLoading: StoryObj<typeof LumenBalance> = {
  name: 'Loading',
  args: {
    ...BalanceDefault.args,
    loading: true,
  },
};

export const BalanceLarge: StoryObj<typeof LumenBalance> = {
  name: 'Large',
  args: {
    ...BalanceDefault.args,
    size: 'lg',
    amount: '987654.321',
  },
};

export default meta;
