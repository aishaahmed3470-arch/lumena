import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenReceive } from '../src/components/LumenReceive';

const noop = () => undefined;

const meta: Meta<typeof LumenReceive> = {
  title: 'Lumen/LumenReceive',
  component: LumenReceive,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    address: { control: 'text' },
    defaultAmount: { control: 'text' },
    defaultMemo: { control: 'text' },
    showAmount: { control: 'boolean' },
    showMemo: { control: 'boolean' },
    onCopy: { action: 'copied' },
  },
};

export const ReceiveDefault: StoryObj<typeof LumenReceive> = {
  name: 'Default',
  args: {
    address: 'GDLG3LO3ILCROFOFASXRWYNO2RHSGHA2BHK3M4PGELIL33WM63HCR7UA',
    onCopy: noop,
  },
};

export const ReceiveWithAmountAndMemo: StoryObj<typeof LumenReceive> = {
  name: 'With Amount And Memo',
  args: {
    ...ReceiveDefault.args,
    defaultAmount: '25',
    defaultMemo: 'invoice 42',
  },
};

export default meta;
