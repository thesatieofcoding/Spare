import { MAINNET_DEMO_FOUNDATION_ACCOUNT, TESTNET_FOUNDATION_ACCOUNT } from "../demo/config";

/** Accounts run by the Spare builder: their donations return to the builder, so the UI labels them as demo. */
export const DEMO_FOUNDATION_ACCOUNTS: ReadonlySet<string> = new Set([
  MAINNET_DEMO_FOUNDATION_ACCOUNT,
  TESTNET_FOUNDATION_ACCOUNT,
]);

export const isDemoFoundation = (account: string): boolean => DEMO_FOUNDATION_ACCOUNTS.has(account);
