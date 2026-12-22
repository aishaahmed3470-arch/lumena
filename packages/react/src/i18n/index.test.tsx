import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  LumenI18nContext,
  resolveTranslations,
  translations,
  useTranslation,
  type LumenLocale,
} from "./index.js";

describe("resolveTranslations", () => {
  it.each(Object.keys(translations) as LumenLocale[])("resolves the %s dictionary", (locale) => {
    expect(resolveTranslations(locale)).toBe(translations[locale]);
  });

  it("falls back to English for unknown locales", () => {
    expect(resolveTranslations("xx-YY")).toBe(translations.en);
    expect(resolveTranslations("")).toBe(translations.en);
  });
});

describe("translations", () => {
  it("defines every English key in every locale", () => {
    const shape = (obj: object): string[] =>
      Object.entries(obj).flatMap(([k, v]) =>
        v && typeof v === "object" ? shape(v).map((s) => `${k}.${s}`) : [k],
      );
    const expected = shape(translations.en).sort();
    for (const dict of Object.values(translations)) {
      expect(shape(dict).sort()).toEqual(expected);
    }
  });

  it("formats interpolated strings", () => {
    expect(translations.en.balance.assetLabel("USDC")).toContain("USDC");
  });
});

describe("useTranslation", () => {
  it("defaults to English", () => {
    const { result } = renderHook(() => useTranslation());
    expect(result.current.locale).toBe("en");
    expect(result.current.t).toBe(translations.en);
  });

  it("switches locale via the provider", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <LumenI18nContext.Provider value={{ locale: "es", t: resolveTranslations("es") }}>
        {children}
      </LumenI18nContext.Provider>
    );
    const { result } = renderHook(() => useTranslation(), { wrapper });
    expect(result.current.locale).toBe("es");
    expect(result.current.t).toBe(translations.es);
  });
});
