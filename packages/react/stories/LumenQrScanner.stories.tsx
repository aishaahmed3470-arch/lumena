import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { LumenQrScanner } from '../src/components/LumenQrScanner';

const noop = () => undefined;

const meta: Meta<typeof LumenQrScanner> = {
  title: 'Lumen/LumenQrScanner',
  component: LumenQrScanner,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Camera-based QR scanner for Stellar public keys and SEP-0007 `web+stellar:pay` URIs. ' +
          'Camera access and the QR decoder are mocked in Storybook so the UI can be verified without a webcam.',
      },
    },
  },
  tags: ['autodocs'],
  argTypes: {
    active: { control: 'boolean' },
    facingMode: {
      control: 'select',
      options: ['environment', 'user'],
    },
    flashEnabled: { control: 'boolean' },
    onScan: { action: 'scanned' },
    onError: { action: 'error' },
    onClose: { action: 'closed' },
  },
};

export const QrScannerDefault: StoryObj<typeof LumenQrScanner> = {
  name: 'Default',
  args: {
    active: true,
    facingMode: 'environment',
    flashEnabled: false,
    onScan: noop,
    onError: noop,
    onClose: noop,
  },
};

export const QrScannerFlashOn: StoryObj<typeof LumenQrScanner> = {
  name: 'Flash On',
  args: {
    ...QrScannerDefault.args,
    flashEnabled: true,
  },
};

export const QrScannerFrontCamera: StoryObj<typeof LumenQrScanner> = {
  name: 'Front Camera',
  args: {
    ...QrScannerDefault.args,
    facingMode: 'user',
  },
};

export default meta;
