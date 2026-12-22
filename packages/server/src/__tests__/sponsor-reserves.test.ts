import { describe, it, expect, beforeEach, jest } from '@jest/globals';

import {
  SponsorReserveExposureReportService,
  SponsorReserveExposureReportError,
  SponsorReserveExposureReportErrorCode,
  DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT,
  MAX_SPONSOR_RESERVE_EXPOSURE_LIMIT,
  type SponsorReserveExposureReport,
  type SponsorReserveExposureEntry,
  type SponsorReserveExposureRepository,
  type SponsorReserveExposureReportOptions,
} from '../services/sponsor-reserve-exposure-report';

const VALID_WALLET = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const VALID_WALLET_2 = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBXQ';

function makeEntry(overrides: Partial<SponsorReserveExposureEntry> = {}): SponsorReserveExposureEntry {
  return {
    wallet: VALID_WALLET,
    asset: 'native',
    sponsoredBalance: '1000000',
    reserveBalance: '500000',
    exposure: '500000',
    entryCount: 2,
    lastUpdatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRepository(
  entries: SponsorReserveExposureEntry[] = [],
): jest.Mocked<SponsorReserveExposureRepository> {
  return {
    listExposureByWallet: jest.fn(async () => entries),
    getExposureForWallet: jest.fn(async (wallet: string) =>
      entries.filter((entry) => entry.wallet === wallet),
    ),
  } as unknown as jest.Mocked<SponsorReserveExposureRepository>;
}

describe('SponsorReserveExposureReportService', () => {
  let repository: jest.Mocked<SponsorReserveExposureRepository>;
  let service: SponsorReserveExposureReportService;

  beforeEach(() => {
    repository = makeRepository();
    service = new SponsorReserveExposureReportService(repository);
  });

  describe('generateReport', () => {
    it('returns an empty report when there is no exposure data', async () => {
      const report = await service.generateReport();

      expect(report).toEqual<SponsorReserveExposureReport>({
        generatedAt: expect.any(String),
        entries: [],
        totals: {
          walletCount: 0,
          entryCount: 0,
          totalSponsoredBalance: '0',
          totalReserveBalance: '0',
          totalExposure: '0',
        },
        truncated: false,
        limit: DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT,
      });
      expect(repository.listExposureByWallet).toHaveBeenCalledTimes(1);
    });

    it('aggregates entries and computes totals for a successful report', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
          entryCount: 2,
        }),
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
          sponsoredBalance: '250000',
          reserveBalance: '100000',
          exposure: '150000',
          entryCount: 1,
        }),
        makeEntry({
          wallet: VALID_WALLET_2,
          asset: 'native',
          sponsoredBalance: '400000',
          reserveBalance: '400000',
          exposure: '0',
          entryCount: 3,
        }),
      ]);

      const report = await service.generateReport();

      expect(report.entries).toHaveLength(3);
      expect(report.totals).toEqual({
        walletCount: 2,
        entryCount: 6,
        totalSponsoredBalance: '1650000',
        totalReserveBalance: '1000000',
        totalExposure: '650000',
      });
      expect(report.truncated).toBe(false);
      expect(report.limit).toBe(DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT);
      expect(Date.parse(report.generatedAt)).not.toBeNaN();
    });

    it('sorts entries by exposure descending and then by wallet ascending', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ wallet: VALID_WALLET_2, exposure: '100' }),
        makeEntry({ wallet: VALID_WALLET, exposure: '500' }),
        makeEntry({ wallet: VALID_WALLET, asset: 'USDC', exposure: '500' }),
      ]);

      const report = await service.generateReport();

      expect(report.entries.map((entry) => entry.exposure)).toEqual(['500', '500', '100']);
      expect(report.entries[0].wallet).toBe(VALID_WALLET);
      expect(report.entries[1].wallet).toBe(VALID_WALLET);
      expect(report.entries[2].wallet).toBe(VALID_WALLET_2);
    });

    it('filters by a single valid wallet', async () => {
      repository.getExposureForWallet.mockResolvedValue([
        makeEntry({ wallet: VALID_WALLET, exposure: '500000' }),
      ]);

      const report = await service.generateReport({ wallet: VALID_WALLET });

      expect(repository.getExposureForWallet).toHaveBeenCalledWith(VALID_WALLET);
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
      expect(report.entries).toHaveLength(1);
      expect(report.entries[0].wallet).toBe(VALID_WALLET);
      expect(report.totals.walletCount).toBe(1);
    });

    it('filters by multiple valid wallets', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ wallet: VALID_WALLET, exposure: '500000' }),
        makeEntry({ wallet: VALID_WALLET_2, exposure: '250000' }),
        makeEntry({
          wallet: 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
          exposure: '999999',
        }),
      ]);

      const report = await service.generateReport({
        wallets: [VALID_WALLET, VALID_WALLET_2],
      });

      expect(report.entries).toHaveLength(2);
      expect(report.entries.map((entry) => entry.wallet).sort()).toEqual(
        [VALID_WALLET, VALID_WALLET_2].sort(),
      );
      expect(report.totals.totalExposure).toBe('750000');
    });

    it('deduplicates repeated wallet filters', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ wallet: VALID_WALLET, exposure: '500000' }),
      ]);

      const report = await service.generateReport({
        wallets: [VALID_WALLET, VALID_WALLET],
      });

      expect(report.entries).toHaveLength(1);
      expect(report.totals.totalExposure).toBe('500000');
    });

    it('filters by asset when provided', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ wallet: VALID_WALLET, asset: 'native', exposure: '500000' }),
        makeEntry({ wallet: VALID_WALLET, asset: 'USDC', exposure: '250000' }),
      ]);

      const report = await service.generateReport({ asset: 'native' });

      expect(report.entries).toHaveLength(1);
      expect(report.entries[0].asset).toBe('native');
      expect(report.totals.totalExposure).toBe('500000');
    });

    it('applies the default limit and marks the report truncated when exceeded', async () => {
      const entries = Array.from({ length: DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT + 5 }, (_, i) =>
        makeEntry({
          wallet: VALID_WALLET,
          asset: `ASSET_${i}`,
          exposure: String(DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT + 5 - i),
        }),
      );
      repository.listExposureByWallet.mockResolvedValue(entries);

      const report = await service.generateReport();

      expect(report.entries).toHaveLength(DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT);
      expect(report.truncated).toBe(true);
      expect(report.limit).toBe(DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT);
    });

    it('does not mark the report truncated when entry count equals the limit', async () => {
      const entries = Array.from({ length: 3 }, (_, i) =>
        makeEntry({ wallet: VALID_WALLET, asset: `ASSET_${i}`, exposure: String(3 - i) }),
      );
      repository.listExposureByWallet.mockResolvedValue(entries);

      const report = await service.generateReport({ limit: 3 });

      expect(report.entries).toHaveLength(3);
      expect(report.truncated).toBe(false);
      expect(report.limit).toBe(3);
    });

    it('accepts the maximum allowed limit', async () => {
      repository.listExposureByWallet.mockResolvedValue([makeEntry()]);

      const report = await service.generateReport({ limit: MAX_SPONSOR_RESERVE_EXPOSURE_LIMIT });

      expect(report.limit).toBe(MAX_SPONSOR_RESERVE_EXPOSURE_LIMIT);
    });

    it('rejects a limit of zero', async () => {
      await expect(service.generateReport({ limit: 0 })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_LIMIT,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects a negative limit', async () => {
      await expect(service.generateReport({ limit: -1 })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_LIMIT,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects a non-integer limit', async () => {
      await expect(service.generateReport({ limit: 1.5 })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_LIMIT,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects a limit above the maximum', async () => {
      await expect(
        service.generateReport({ limit: MAX_SPONSOR_RESERVE_EXPOSURE_LIMIT + 1 }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_LIMIT,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects an invalid wallet filter', async () => {
      await expect(service.generateReport({ wallet: 'not-a-wallet' })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_WALLET,
      });
      expect(repository.getExposureForWallet).not.toHaveBeenCalled();
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects an empty wallet filter string', async () => {
      await expect(service.generateReport({ wallet: '' })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_WALLET,
      });
    });

    it('rejects an invalid wallet in the wallets filter list', async () => {
      await expect(
        service.generateReport({ wallets: [VALID_WALLET, 'invalid'] }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_WALLET,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects when both wallet and wallets filters are provided', async () => {
      await expect(
        service.generateReport({ wallet: VALID_WALLET, wallets: [VALID_WALLET_2] }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.CONFLICTING_FILTERS,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('rejects an empty wallets filter list', async () => {
      await expect(service.generateReport({ wallets: [] })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_WALLET,
      });
    });

    it('rejects an empty asset filter', async () => {
      await expect(service.generateReport({ asset: '   ' })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_ASSET,
      });
      expect(repository.listExposureByWallet).not.toHaveBeenCalled();
    });

    it('wraps repository failures in a report error', async () => {
      repository.listExposureByWallet.mockRejectedValue(new Error('database unavailable'));

      await expect(service.generateReport()).rejects.toBeInstanceOf(
        SponsorReserveExposureReportError,
      );
      await expect(service.generateReport()).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.REPOSITORY_FAILURE,
      });
    });

    it('wraps single-wallet repository failures in a report error', async () => {
      repository.getExposureForWallet.mockRejectedValue(new Error('connection reset'));

      await expect(service.generateReport({ wallet: VALID_WALLET })).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.REPOSITORY_FAILURE,
      });
    });

    it('rejects malformed entries returned by the repository', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ exposure: 'not-a-number' }),
      ]);

      await expect(service.generateReport()).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_ENTRY,
      });
    });

    it('rejects entries with negative exposure values', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ exposure: '-1' }),
      ]);

      await expect(service.generateReport()).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_ENTRY,
      });
    });

    it('rejects entries with an invalid wallet address', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ wallet: 'invalid-wallet' }),
      ]);

      await expect(service.generateReport()).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_ENTRY,
      });
    });

    it('handles large exposure values without precision loss', async () => {
      const large = '9223372036854775807';
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({ exposure: large, sponsoredBalance: large, reserveBalance: '0' }),
        makeEntry({ wallet: VALID_WALLET_2, exposure: '1', sponsoredBalance: '1', reserveBalance: '0' }),
      ]);

      const report = await service.generateReport();

      expect(report.totals.totalExposure).toBe('9223372036854775808');
    });

    it('does not mutate the entries returned by the repository', async () => {
      const original = [
        makeEntry({ wallet: VALID_WALLET_2, exposure: '100' }),
        makeEntry({ wallet: VALID_WALLET, exposure: '500' }),
      ];
      const snapshot = JSON.parse(JSON.stringify(original));
      repository.listExposureByWallet.mockResolvedValue(original);

      await service.generateReport();

      expect(original).toEqual(snapshot);
    });
  });

  describe('getWalletExposure', () => {
    it('returns the exposure entries for a valid wallet', async () => {
      repository.getExposureForWallet.mockResolvedValue([
        makeEntry({ wallet: VALID_WALLET, exposure: '500000' }),
      ]);

      const entries = await service.getWalletExposure(VALID_WALLET);

      expect(repository.getExposureForWallet).toHaveBeenCalledWith(VALID_WALLET);
      expect(entries).toHaveLength(1);
      expect(entries[0].exposure).toBe('500000');
    });

    it('returns an empty list when the wallet has no exposure', async () => {
      repository.getExposureForWallet.mockResolvedValue([]);

      const entries = await service.getWalletExposure(VALID_WALLET);

      expect(entries).toEqual([]);
    });

    it('rejects an invalid wallet address', async () => {
      await expect(service.getWalletExposure('bad-wallet')).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_WALLET,
      });
      expect(repository.getExposureForWallet).not.toHaveBeenCalled();
    });

    it('wraps repository failures', async () => {
      repository.getExposureForWallet.mockRejectedValue(new Error('timeout'));

      await expect(service.getWalletExposure(VALID_WALLET)).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.REPOSITORY_FAILURE,
      });
    });
  });

  describe('constructor', () => {
    it('throws when no repository is provided', () => {
      expect(
        () =>
          new SponsorReserveExposureReportService(
            undefined as unknown as SponsorReserveExposureRepository,
          ),
      ).toThrow(SponsorReserveExposureReportError);
    });

    it('uses the default options when none are provided', () => {
      const options: SponsorReserveExposureReportOptions = service.getOptions();

      expect(options.defaultLimit).toBe(DEFAULT_SPONSOR_RESERVE_EXPOSURE_LIMIT);
      expect(options.maxLimit).toBe(MAX_SPONSOR_RESERVE_EXPOSURE_LIMIT);
    });
  });

  describe('reconcileSponsorBalances', () => {
    function makeInternalRecord(
      overrides: Partial<{
        wallet: string;
        asset: string;
        sponsoredBalance: string;
        reserveBalance: string;
      }> = {},
    ) {
      return {
        wallet: VALID_WALLET,
        asset: 'native',
        sponsoredBalance: '1000000',
        reserveBalance: '500000',
        ...overrides,
      };
    }

    it('reports matched records when on-chain and internal balances agree', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
        }),
      ]);

      const result = await service.reconcileSponsorBalances({
        internalRecords: [makeInternalRecord()],
      });

      expect(result.matched).toHaveLength(1);
      expect(result.mismatched).toHaveLength(0);
      expect(result.matched[0]).toMatchObject({
        wallet: VALID_WALLET,
        asset: 'native',
        onChainSponsoredBalance: '1000000',
        internalSponsoredBalance: '1000000',
        onChainReserveBalance: '500000',
        internalReserveBalance: '500000',
      });
      expect(result.totals.matchedCount).toBe(1);
      expect(result.totals.mismatchedCount).toBe(0);
    });

    it('reports mismatched records when balances diverge', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
        }),
      ]);

      const result = await service.reconcileSponsorBalances({
        internalRecords: [
          makeInternalRecord({ sponsoredBalance: '900000', reserveBalance: '500000' }),
        ],
      });

      expect(result.matched).toHaveLength(0);
      expect(result.mismatched).toHaveLength(1);
      expect(result.mismatched[0]).toMatchObject({
        wallet: VALID_WALLET,
        asset: 'native',
        onChainSponsoredBalance: '1000000',
        internalSponsoredBalance: '900000',
        sponsoredBalanceDelta: '100000',
        onChainReserveBalance: '500000',
        internalReserveBalance: '500000',
        reserveBalanceDelta: '0',
      });
      expect(result.totals.mismatchedCount).toBe(1);
    });

    it('treats differences within the tolerance as matched', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
        }),
      ]);

      const result = await service.reconcileSponsorBalances({
        internalRecords: [
          makeInternalRecord({ sponsoredBalance: '1000005', reserveBalance: '499995' }),
        ],
        tolerance: '5',
      });

      expect(result.matched).toHaveLength(1);
      expect(result.mismatched).toHaveLength(0);
    });

    it('treats differences exactly at the tolerance boundary as matched', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
        }),
      ]);

      const result = await service.reconcileSponsorBalances({
        internalRecords: [
          makeInternalRecord({ sponsoredBalance: '1000010', reserveBalance: '500000' }),
        ],
        tolerance: '10',
      });

      expect(result.matched).toHaveLength(1);
      expect(result.mismatched).toHaveLength(0);
    });

    it('treats differences just beyond the tolerance boundary as mismatched', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
        }),
      ]);

      const result = await service.reconcileSponsorBalances({
        internalRecords: [
          makeInternalRecord({ sponsoredBalance: '1000011', reserveBalance: '500000' }),
        ],
        tolerance: '10',
      });

      expect(result.matched).toHaveLength(0);
      expect(result.mismatched).toHaveLength(1);
      expect(result.mismatched[0].sponsoredBalanceDelta).toBe('11');
    });

    it('uses a zero tolerance by default', async () => {
      repository.listExposureByWallet.mockResolvedValue([
        makeEntry({
          wallet: VALID_WALLET,
          asset: 'native',
          sponsoredBalance: '1000000',
          reserveBalance: '500000',
          exposure: '500000',
        }),
      ]);

      const result = await service.reconcileSponsorBalances({
        internalRecords: [makeInternalRecord({ sponsoredBalance: '1000001' })],
      });

      expect(result.mismatched).toHaveLength(1);
    });

    it('rejects invalid internal record input', async () => {
      repository.listExposureByWallet.mockResolvedValue([makeEntry()]);

      await expect(
        service.reconcileSponsorBalances({
          internalRecords: [makeInternalRecord({ wallet: 'not-a-wallet' })],
        }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_INTERNAL_RECORD,
      });
    });

    it('rejects internal records with malformed balances', async () => {
      repository.listExposureByWallet.mockResolvedValue([makeEntry()]);

      await expect(
        service.reconcileSponsorBalances({
          internalRecords: [makeInternalRecord({ sponsoredBalance: 'not-a-number' })],
        }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_INTERNAL_RECORD,
      });
    });

    it('rejects a negative tolerance', async () => {
      repository.listExposureByWallet.mockResolvedValue([makeEntry()]);

      await expect(
        service.reconcileSponsorBalances({
          internalRecords: [makeInternalRecord()],
          tolerance: '-1',
        }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.INVALID_TOLERANCE,
      });
    });

    it('wraps on-chain load failures in a repository failure error', async () => {
      repository.listExposureByWallet.mockRejectedValue(new Error('rpc unavailable'));

      await expect(
        service.reconcileSponsorBalances({
          internalRecords: [makeInternalRecord()],
        }),
      ).rejects.toMatchObject({
        code: SponsorReserveExposureReportErrorCode.REPOSITORY_FAILURE,
      });
    });
  });
});