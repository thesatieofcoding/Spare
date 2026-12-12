// Types for scripts/spare-hash.mjs (used by scripts/testnet-seed/run.mts).
export declare const MAX_EVIDENCE_BYTES: number;
export declare function sha256Hex(bytes: Uint8Array): string;
export declare function evidenceUrl(website: string): string;
export declare function fetchEvidence(
  website: string,
  fetchImpl?: typeof fetch,
): Promise<{ url: string; bytes: Uint8Array; hash: string; cors: boolean }>;
