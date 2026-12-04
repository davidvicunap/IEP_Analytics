// The demo's SEC sample: what scripts/record-sec-sample.ts writes and the demo server reads.
export const SAMPLE_DIR = "demo/sec-sample";

export interface SampleManifest {
  recordedAt: string; // when the SEC answered: the "updated" time of every sample figure
  symbols: string[]; // companies with statements and filings
  companies: number; // companies with yearly figures (the sample plus their industry peers)
  metricsYear: number;
  requests: number;
}
