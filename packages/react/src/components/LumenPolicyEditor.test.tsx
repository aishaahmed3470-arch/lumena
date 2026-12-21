import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LumenPolicyEditor } from "./LumenPolicyEditor.js";

const ADDRESS = "GDLG3LO3ILCROFOFASXRWYNO2RHSGHA2BHK3M4PGELIL33WM63HCR7UA";
const CONTRACT = "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE";

function okFetch(body: unknown = { ok: true }) {
  return vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });
}

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const submit = () => fireEvent.click(screen.getByRole("button", { name: /save policy/i }));

describe("LumenPolicyEditor", () => {
  it("prefills the form from initial rules", () => {
    render(
      <LumenPolicyEditor
        walletId="w1"
        initialRules={[
          { type: "spend_limit", asset: "USDC", maxDaily: "100", maxPerTx: "10" },
          { type: "allowlist", destinations: [ADDRESS] },
          { type: "blocklist", destinations: [ADDRESS] },
          { type: "contract_allowlist", allowedContracts: [{ contractId: CONTRACT, methods: ["a", "b"] }] },
        ]}
      />,
    );
    expect(field(/^asset/i).value).toBe("USDC");
    expect(field(/daily limit/i).value).toBe("100");
    expect(field(/per-transaction/i).value).toBe("10");
    expect(field(/whitelist/i).value).toBe(ADDRESS);
    expect(field(/blocklist/i).value).toBe(ADDRESS);
    expect(field(/contract call/i).value).toBe(`${CONTRACT}:a,b`);
  });

  it("requires at least one rule", async () => {
    const fetchImpl = okFetch();
    render(<LumenPolicyEditor walletId="w1" fetchImpl={fetchImpl} />);
    submit();
    expect(await screen.findByText("At least one rule is required")).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("validates spend limit amounts", async () => {
    render(<LumenPolicyEditor walletId="w1" fetchImpl={okFetch()} />);
    fireEvent.change(field(/daily limit/i), { target: { value: "abc" } });
    fireEvent.change(field(/per-transaction/i), { target: { value: "0" } });
    submit();
    expect(await screen.findByText("Daily limit must be a positive number")).toBeInTheDocument();
    expect(screen.getByText("Per-transaction limit must be a positive number")).toBeInTheDocument();
  });

  it("flags invalid Stellar addresses live and disables submit", () => {
    render(<LumenPolicyEditor walletId="w1" />);
    fireEvent.change(field(/whitelist/i), { target: { value: "bad" } });
    fireEvent.change(field(/blocklist/i), { target: { value: "worse" } });
    expect(screen.getByText("'bad' is not a valid Stellar address")).toBeInTheDocument();
    expect(screen.getByText("'worse' is not a valid Stellar address")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save policy/i })).toBeDisabled();
  });

  it("rejects invalid contract ids", async () => {
    render(<LumenPolicyEditor walletId="w1" fetchImpl={okFetch()} />);
    fireEvent.change(field(/contract call/i), { target: { value: "nope:foo" } });
    submit();
    expect(await screen.findByText("Invalid contract address: nope")).toBeInTheDocument();
  });

  it("submits all rules and reports success", async () => {
    const fetchImpl = okFetch({ id: "p1" });
    const onSaved = vi.fn();
    render(<LumenPolicyEditor walletId="w 1" baseUrl="http://x" fetchImpl={fetchImpl} onSaved={onSaved} />);
    fireEvent.change(field(/daily limit/i), { target: { value: "50" } });
    fireEvent.change(field(/whitelist/i), { target: { value: `${ADDRESS}\n\n` } });
    fireEvent.change(field(/blocklist/i), { target: { value: ADDRESS } });
    fireEvent.change(field(/contract call/i), { target: { value: `${CONTRACT}\n${CONTRACT}:pay, ` } });
    submit();

    expect(await screen.findByText("Policy saved")).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledWith({ id: "p1" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://x/policy/w%201");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({
      walletId: "w 1",
      rules: [
        { type: "spend_limit", asset: "XLM", maxPerTx: "50", maxDaily: "50" },
        { type: "allowlist", destinations: [ADDRESS] },
        { type: "blocklist", destinations: [ADDRESS] },
        {
          type: "contract_allowlist",
          allowedContracts: [{ contractId: CONTRACT }, { contractId: CONTRACT, methods: ["pay"] }],
        },
      ],
    });
  });

  it("shows server errors", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    render(<LumenPolicyEditor walletId="w1" fetchImpl={fetchImpl} />);
    fireEvent.change(field(/daily limit/i), { target: { value: "5" } });
    submit();
    expect(await screen.findByText("Failed to update policy for wallet w1: 500")).toBeInTheDocument();
  });

  it("shows network errors and clears saving state", async () => {
    const fetchImpl = vi.fn().mockRejectedValue("offline");
    render(<LumenPolicyEditor walletId="w1" fetchImpl={fetchImpl} />);
    fireEvent.change(field(/daily limit/i), { target: { value: "5" } });
    submit();
    expect(await screen.findByText("offline")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /save policy/i })).not.toBeDisabled());
  });
});
