import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import DashboardIndex from "../src/components/DashboardIndex.astro";
import FoundationDashboard from "../src/components/FoundationDashboard.astro";
import FoundationsDirectory from "../src/components/FoundationsDirectory.astro";
import { MAINNET_DEMO_FOUNDATION_ACCOUNT, TESTNET_FOUNDATION_ACCOUNT } from "../src/demo/config";
import { en } from "../src/i18n/en";
import { es } from "../src/i18n/es";
import { isDemoFoundation } from "../src/lib/demo-foundation";
import { loadSnapshot } from "../src/lib/snapshot-source";

const render = async (c: Parameters<AstroContainer["renderToString"]>[0], props: Record<string, unknown>) =>
  (await AstroContainer.create()).renderToString(c, { props });

describe("isDemoFoundation", () => {
  it("is true for the mainnet and testnet demo accounts only", () => {
    expect(isDemoFoundation(MAINNET_DEMO_FOUNDATION_ACCOUNT)).toBe(true);
    expect(isDemoFoundation(TESTNET_FOUNDATION_ACCOUNT)).toBe(true);
    expect(isDemoFoundation("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBe(false);
  });
});

describe("demo copy", () => {
  it("exists in both languages", () => {
    for (const t of [en, es]) {
      expect(t.demoFoundation.label.trim()).not.toBe("");
      expect(t.demoFoundation.note.trim()).not.toBe("");
    }
    expect(en.demoFoundation.label).toBe("Demo");
  });
});

describe("demo label rendering", () => {
  let base: Awaited<ReturnType<typeof loadSnapshot>>;
  beforeAll(async () => {
    base = await loadSnapshot({ env: {} });
  });
  const as = (account: string) => ({ ...base.view.foundations[0]!, account });
  const demo = () => as(MAINNET_DEMO_FOUNDATION_ACCOUNT);
  const plain = () => as(base.view.foundations[0]!.account === MAINNET_DEMO_FOUNDATION_ACCOUNT ? "GOTHER" : base.view.foundations[0]!.account);

  for (const [lang, t] of [["en", en], ["es", es]] as const) {
    const label = `>${t.demoFoundation.label}<`;
    it(`${lang}: directory card, index card and detail page show the label for demo`, async () => {
      expect(await render(FoundationsDirectory, { lang, foundations: [demo()] })).toContain(label);
      expect(
        await render(DashboardIndex, { lang, foundations: [demo()], generatedAt: base.view.generatedAt, sample: false }),
      ).toContain(label);
      const page = await render(FoundationDashboard, {
        lang, foundation: demo(), network: "mainnet", generatedAt: base.view.generatedAt, sample: false,
      });
      expect(page).toContain(label);
      expect(page).toContain(t.demoFoundation.note);
    });
    it(`${lang}: non-demo foundations get no label or note`, async () => {
      expect(await render(FoundationsDirectory, { lang, foundations: [plain()] })).not.toContain(label);
      expect(
        await render(DashboardIndex, { lang, foundations: [plain()], generatedAt: base.view.generatedAt, sample: false }),
      ).not.toContain(label);
      const page = await render(FoundationDashboard, {
        lang, foundation: plain(), network: "mainnet", generatedAt: base.view.generatedAt, sample: false,
      });
      expect(page).not.toContain(label);
      expect(page).not.toContain(t.demoFoundation.note);
    });
  }
});
