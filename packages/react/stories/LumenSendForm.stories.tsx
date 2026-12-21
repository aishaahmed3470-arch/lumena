import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenSendForm } from '../src/components/LumenSendForm';

const meta: Meta<typeof LumenSendForm> = {
  title: 'Lumen/LumenSendForm',
  component: LumenSendForm,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Send form with G/M/federation destinations, memo-required warnings (SEP-0029) and a review step. ' +
          'Federation and memo-required lookups are mocked in Storybook.',
      },
    },
  },
  tags: ['autodocs'],
  argTypes: {
    assetCode: { control: 'text' },
    onSubmit: { action: 'submitted' },
  },
};

export const SendFormDefault: StoryObj<typeof LumenSendForm> = {
  name: 'Default',
  args: {
    assetCode: 'XLM',
    onSubmit: async () => ({ hash: 'a1b2c3d4e5f6' }),
    resolveFederation: async () => ({
      accountId: 'GDLG3LO3ILCROFOFASXRWYNO2RHSGHA2BHK3M4PGELIL33WM63HCR7UA',
    }),
    isMemoRequired: async () => false,
  },
};

export const SendFormMemoRequired: StoryObj<typeof LumenSendForm> = {
  name: 'Memo Required Destination',
  args: {
    ...SendFormDefault.args,
    isMemoRequired: async () => true,
  },
};

export default meta;
