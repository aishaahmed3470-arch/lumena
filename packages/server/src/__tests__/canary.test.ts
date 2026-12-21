import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CanaryDaemon } from "../canary/daemon";
import {
  recordCanaryRun,
  setConsecutiveFailures,
  recordCanaryAlert,
  canaryRegister,
  canaryRunsTotal,
  canaryConsecutiveFailures,
  canaryAlertsTotal,
  canaryConfirmationLatencySeconds,
} from "../canary/metrics";
import { resolveRouteLabel, register } from "../metrics";

const COSIGNER = "G" + "A".repeat(55);

function make(opts: { submit?: any; getTransaction?: any } = {}) {
  const feeSponsor = { submit: opts.submit ?? vi.fn().mockResolvedValue({ hash: "abc" }) };
  const client = { getTransaction: opts.getTransaction ?? vi.fn().mockResolvedValue({ successful: true }) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const daemon = new CanaryDaemon({
    client: client as any,
    feeSponsor: feeSponsor as any,
    cosignerPublicKey: COSIGNER,
    intervalMs: 1000,
    confirmationTimeoutMs: 3000,
    logger: logger as any,
  });
  return { daemon, feeSponsor, client, logger };
}

describe("canary daemon", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("records a successful run", async () => {
    const { daemon, feeSponsor } = make();
    const res = await daemon.runOnce();
    expect(res).toMatchObject({ success: true, hash: "abc", timedOut: false });
    expect(feeSponsor.submit).toHaveBeenCalledWith(
      expect.objectContaining({ sourceAccount: COSIGNER, destination: COSIGNER, amount: "0.00001", asset: "XLM" }),
    );
    expect(daemon.getConsecutiveFailures()).toBe(0);
    expect(daemon.getLastResult()).toBe(res);
    expect(daemon.getLatencyHistogram()).toHaveLength(1);
  });

  it("fails when no hash is returned", async () => {
    const { daemon } = make({ submit: vi.fn().mockResolvedValue({}) });
    const res = await daemon.runOnce();
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/hash/);
    expect(daemon.getConsecutiveFailures()).toBe(1);
    expect(daemon.getAlertCount()).toBe(0);
  });

  it("alerts after consecutive failures and resets on success", async () => {
    const submit = vi.fn().mockRejectedValue(new Error("boom"));
    const { daemon, logger } = make({ submit });
    expect((await daemon.runOnce()).error).toBe("boom");
    await daemon.runOnce();
    expect(daemon.getConsecutiveFailures()).toBe(2);
    expect(daemon.getAlertCount()).toBe(1);
    expect(logger.error).toHaveBeenCalled();
    submit.mockResolvedValue({ hash: "h" });
    await daemon.runOnce();
    expect(daemon.getConsecutiveFailures()).toBe(0);
  });

  it("reports on-chain failure", async () => {
    const { daemon } = make({ getTransaction: vi.fn().mockResolvedValue({ successful: false }) });
    const res = await daemon.runOnce();
    expect(res).toMatchObject({ success: false, timedOut: false, error: "canary transaction failed on-chain" });
  });

  it("polls through transient errors then confirms", async () => {
    const getTransaction = vi
      .fn()
      .mockRejectedValueOnce(new Error("404"))
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ successful: true });
    const { daemon } = make({ getTransaction });
    const p = daemon.runOnce();
    await vi.advanceTimersByTimeAsync(2500);
    expect((await p).success).toBe(true);
    expect(getTransaction).toHaveBeenCalledTimes(3);
  });

  it("times out and alerts immediately", async () => {
    const { daemon } = make({ getTransaction: vi.fn().mockResolvedValue(null) });
    const p = daemon.runOnce();
    await vi.advanceTimersByTimeAsync(5000);
    const res = await p;
    expect(res).toMatchObject({ success: false, timedOut: true });
    expect(daemon.getAlertCount()).toBe(1);
  });

  it("skips overlapping runs", async () => {
    let resolve!: (v: any) => void;
    const submit = vi.fn(() => new Promise((r) => (resolve = r)));
    const { daemon } = make({ submit });
    const first = daemon.runOnce();
    const second = await daemon.runOnce();
    expect(second.error).toMatch(/in progress/);
    resolve({ hash: "x" });
    await vi.advanceTimersByTimeAsync(10);
    await first;
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("schedules runs on start and stops cleanly", async () => {
    const { daemon, feeSponsor } = make();
    daemon.start();
    daemon.start(); // idempotent
    expect(daemon.isRunning()).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    expect(feeSponsor.submit.mock.calls.length).toBeGreaterThanOrEqual(3);
    daemon.stop();
    expect(daemon.isRunning()).toBe(false);
    const calls = feeSponsor.submit.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(feeSponsor.submit.mock.calls.length).toBe(calls);
  });
});

describe("canary metrics", () => {
  beforeEach(() => {
    canaryRunsTotal.reset();
    canaryConfirmationLatencySeconds.reset();
    canaryAlertsTotal.reset();
  });

  it("records run status and latency only for success", async () => {
    recordCanaryRun("success", 1.5);
    recordCanaryRun("failure", 2);
    recordCanaryRun("timeout");
    const runs = await canaryRunsTotal.get();
    expect(runs.values.map((v) => v.labels.status).sort()).toEqual(["failure", "success", "timeout"]);
    const hist = await canaryConfirmationLatencySeconds.get();
    const count = hist.values.find((v) => v.metricName?.endsWith("_count"));
    expect(count?.value).toBe(1);
    expect(count?.labels.status).toBe("success");
  });

  it("ignores non-finite latency", async () => {
    recordCanaryRun("success", NaN);
    const hist = await canaryConfirmationLatencySeconds.get();
    expect(hist.values.find((v) => v.metricName?.endsWith("_count"))?.value ?? 0).toBe(0);
  });

  it("sets gauge and increments alerts", async () => {
    setConsecutiveFailures(3);
    recordCanaryAlert();
    expect((await canaryConsecutiveFailures.get()).values[0].value).toBe(3);
    expect((await canaryAlertsTotal.get()).values[0].value).toBe(1);
    expect(canaryRegister).toBe(register);
  });
});

describe("metrics resolveRouteLabel", () => {
  it("prefers matched route templates", () => {
    expect(resolveRouteLabel({ route: { path: "/policy/:walletId" }, baseUrl: "/api" } as any)).toBe(
      "/api/policy/:walletId",
    );
  });

  it("sanitises identifiers to bound label cardinality", () => {
    const pk = "G" + "B".repeat(55);
    expect(resolveRouteLabel({ path: `/policy/${pk}` } as any)).toBe("/policy/:id");
    expect(resolveRouteLabel({ path: "/tx/deadbeefdeadbeef" } as any)).toBe("/tx/:id");
    expect(resolveRouteLabel({ path: "/s/123e4567-e89b-12d3-a456-426614174000" } as any)).toBe("/s/:id");
    expect(resolveRouteLabel({ url: "/health?x=1" } as any)).toBe("/health");
    expect(resolveRouteLabel({} as any)).toBe("/");
  });
});
