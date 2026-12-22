import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenTransactionFeed } from '../src/components/LumenTransactionFeed';

const noop = () => undefined;

const meta: Meta<typeof LumenTransactionFeed> = {
  title: 'Lumen/LumenTransactionFeed',
  component: LumenTransactionFeed,
  parameters: {
    layout: 'padded',
  },
  tags: ['autodocs'],
  argTypes: {
    transactions: { control: 'object' },
    loading: { control: 'boolean' },
    emptyMessage: { control: 'text' },
    maxItems: { control: { type: 'number', min: 1, max: 50 } },
    onTransactionClick: { action: 'transactionClicked' },
  },
};

const sampleTransactions = [
  {
    id: 'tx-1',
    hash: 'a1b2c3d4e5f6',
    type: 'payment' as const,
    amount: '100.00',
    asset: 'XLM',
    status: 'success' as const,
    timestamp: '2024-01-15T10:30:00Z',
    from: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
    to: 'GZYXWVUTSRQPONMLKJIHGFEDCBA765432ZYXWVUTSRQPONMLKJIHGFED',
  },
  {
    id: 'tx-2',
    hash: 'f6e5d4c3b2a1',
    type: 'swap' as const,
    amount: '50.00',
    asset: 'USDC',
    status: 'pending' as const,
    timestamp: '2024-01-15T09:12:00Z',
    from: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
    to: 'GZYXWVUTSRQPONMLKJIHGFEDCBA765432ZYXWVUTSRQPONMLKJIHGFED',
  },
  {
    id: 'tx-3',
    hash: '1234567890ab',
    type: 'payment' as const,
    amount: '25.00',
    asset: 'XLM',
    status: 'failed' as const,
    timestamp: '2024-01-14T18:45:00Z',
    from: 'GZYXWVUTSRQPONMLKJIHGFEDCBA765432ZYXWVUTSRQPONMLKJIHGFED',
    to: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
  },
];

export const TransactionFeedDefault: StoryObj<typeof LumenTransactionFeed> = {
  name: 'Default',
  args: {
    transactions: sampleTransactions,
    loading: false,
    emptyMessage: 'No transactions yet.',
    maxItems: 10,
    onTransactionClick: noop,
  },
};

export const TransactionFeedLoading: StoryObj<typeof LumenTransactionFeed> = {
  name: 'Loading',
  args: {
    ...TransactionFeedDefault.args,
    transactions: [],
    loading: true,
  },
};

export const TransactionFeedEmpty: StoryObj<typeof LumenTransactionFeed> = {
  name: 'Empty',
  args: {
    ...TransactionFeedDefault.args,
    transactions: [],
    loading: false,
  },
};

export default meta;
