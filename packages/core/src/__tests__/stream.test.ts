import { describe, expect, it, vi } from "vitest";
import { StreamClient, type WebSocketLike } from "../stellar/stream.js";

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: any = null;
  onmessage: any = null;
  onerror: any = null;
  onclose: any = null;
  constructor(public url: string) {}
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.({}); }
  message(data: unknown) { this.onmessage?.({ data: typeof data === "string" ? data : JSON.stringify(data) }); }
  drop() { this.onclose?.({}); }
}

function setup(opts: Record<string, unknown> = {}) {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const clearTimeoutFn = vi.fn();
  const client = new StreamClient({
    horizonUrl: "https://horizon.example.com/",
    sorobanUrl: "http://rpc.example.com",
    initialBackoffMs: 100,
    maxBackoffMs: 1000,
    backoffFactor: 2,
    jitterRatio: 0,
    webSocketFactory: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    setTimeoutFn: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeoutFn,
    ...opts,
  } as any);
  return { client, sockets, timers, clearTimeoutFn };
}

describe("stellar/stream", () => {
  it("builds websocket URLs per topic", () => {
    const { client, sockets } = setup();
    client.subscribe("payments", { account: "GA", cursor: "5" });
    client.subscribe("account", { account: "GB" });
    client.subscribe("transaction", { transactionHash: "abc" });
    client.subscribe("contract", { contractId: "C1" });
    expect(sockets.map((s) => s.url)).toEqual([
      "wss://horizon.example.com/accounts/GA/payments?cursor=5",
      "wss://horizon.example.com/accounts/GB",
      "wss://horizon.example.com/transactions/abc",
      "ws://rpc.example.com/events",
    ]);
  });

  it("sends subscribe message on open and transitions state", () => {
    const { client, sockets } = setup();
    const states: string[] = [];
    client.on("state", (s) => states.push(s));
    client.subscribe("contract", { contractId: "C1", topics: ["t"] } as any);
    sockets[0].open();
    expect(JSON.parse(sockets[0].sent[0])).toMatchObject({ method: "subscribe", params: { contractId: "C1" } });
    expect(states).toEqual(["connecting", "open"]);
    expect(client.getState()).toBe("open");
  });

  it("emits normalized events and advances cursor", () => {
    const { client, sockets } = setup();
    const events: any[] = [];
    client.on("event", (e) => events.push(e));
    const id = client.subscribe("payments", { account: "GA" });
    sockets[0].open();
    sockets[0].message({ paging_token: "10", from: "GX", amount: "5" });
    sockets[0].message("not json");
    sockets[0].message({ pagingToken: "11" });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ type: "payment", id: "10", account: "GA", amount: "5" });
    expect(client.getSubscriptions().find((s) => s.id === id)?.cursor).toBe("11");
  });

  it("ignores non-string messages", () => {
    const { client, sockets } = setup();
    const listener = vi.fn();
    client.on("event", listener);
    client.subscribe("account", { account: "GA" });
    sockets[0].onmessage({ data: new ArrayBuffer(1) });
    expect(listener).not.toHaveBeenCalled();
  });

  it("reconnects with exponential backoff capped at max, resuming from cursor", () => {
    const { client, sockets, timers } = setup();
    client.subscribe("payments", { account: "GA" });
    sockets[0].open();
    sockets[0].message({ paging_token: "42" });

    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      sockets[sockets.length - 1].drop();
      expect(client.getState()).toBe("reconnecting");
      delays.push(timers[timers.length - 1].ms);
      timers[timers.length - 1].fn();
    }
    expect(delays).toEqual([100, 200, 400, 800, 1000]);
    expect(sockets[sockets.length - 1].url).toContain("cursor=42");

    sockets[sockets.length - 1].open();
    sockets[sockets.length - 1].drop();
    expect(timers[timers.length - 1].ms).toBe(100);
  });

  it("schedules reconnect when the factory throws", () => {
    let calls = 0;
    const errors: Error[] = [];
    const { client, timers } = setup({
      webSocketFactory: () => {
        calls++;
        throw new Error("boom");
      },
    });
    client.on("error", (e) => errors.push(e));
    client.subscribe("account", { account: "GA" });
    expect(errors[0].message).toBe("boom");
    expect(timers).toHaveLength(1);
    timers[0].fn();
    expect(calls).toBe(2);
  });

  it("emits socket errors", () => {
    const { client, sockets } = setup();
    const errors: Error[] = [];
    client.on("error", (e) => errors.push(e));
    client.subscribe("account", { account: "GA" });
    sockets[0].onerror({});
    expect(errors[0].message).toBe("WebSocket error");
  });

  it("unsubscribe closes the socket and prevents reconnect", () => {
    const { client, sockets, timers } = setup();
    const id = client.subscribe("account", { account: "GA" });
    expect(client.unsubscribe(id)).toBe(true);
    expect(client.unsubscribe(id)).toBe(false);
    expect(sockets[0].closed).toBe(true);
    sockets[0].drop();
    expect(timers).toHaveLength(0);
  });

  it("close tears everything down and blocks new subscriptions", () => {
    const { client, sockets, timers, clearTimeoutFn } = setup();
    client.subscribe("account", { account: "GA" });
    sockets[0].drop();
    client.close();
    expect(clearTimeoutFn).toHaveBeenCalled();
    expect(client.getState()).toBe("closed");
    expect(client.getSubscriptions()).toEqual([]);
    expect(() => client.subscribe("account")).toThrow(/closed/);
    timers[0].fn();
    expect(sockets).toHaveLength(1);
  });

  it("closes on abort signal", () => {
    const ctrl = new AbortController();
    const { client } = setup({ signal: ctrl.signal });
    client.subscribe("account", { account: "GA" });
    ctrl.abort();
    expect(client.getState()).toBe("closed");

    const pre = new AbortController();
    pre.abort();
    expect(() => setup({ signal: pre.signal }).client.subscribe("account")).toThrow(/closed/);
  });

  it("off removes listeners", () => {
    const { client, sockets } = setup();
    const l = vi.fn();
    client.on("event", l);
    client.off("event", l);
    client.subscribe("account", { account: "GA" });
    sockets[0].message({ id: "1" });
    expect(l).not.toHaveBeenCalled();
  });

  describe("trackTransaction", () => {
    it("resolves on terminal status and unsubscribes", async () => {
      const { client, sockets } = setup();
      const p = client.trackTransaction("abc");
      sockets[0].open();
      sockets[0].message({ hash: "abc", status: "pending" });
      sockets[0].message({ hash: "abc", status: "confirmed", ledger: "7", result_code: "tx_success" });
      await expect(p).resolves.toMatchObject({ status: "success", ledger: 7, resultCode: "tx_success" });
      expect(client.getSubscriptions()).toHaveLength(0);
    });

    it("maps failed statuses", async () => {
      const { client, sockets } = setup();
      const p = client.trackTransaction("abc");
      sockets[0].message({ state: "rejected" });
      await expect(p).resolves.toMatchObject({ status: "failed", hash: "abc" });
    });

    it("rejects on timeout", async () => {
      const { client, timers } = setup();
      const p = client.trackTransaction("abc", { timeoutMs: 500 });
      expect(timers[0].ms).toBe(500);
      timers[0].fn();
      await expect(p).rejects.toThrow(/Timed out tracking transaction abc after 500ms/);
    });

    it("rejects on close and invalid input", async () => {
      const { client } = setup();
      const p = client.trackTransaction("abc");
      client.close();
      await expect(p).rejects.toThrow(/closed while tracking/);
      await expect(client.trackTransaction("")).rejects.toThrow(/required/);
      await expect(client.trackTransaction("x")).rejects.toThrow(/closed/);
    });
  });
});
