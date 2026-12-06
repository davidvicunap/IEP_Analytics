"use client";

// Browser side of the hub's SEC summaries: the whole companies list in one request (split past
// MAX_SNAPSHOT_BATCH), each row on its own (lib/batchRows.ts).
import { settleRows as settle, useBatchRows, type RowState } from "./batchRows";
import type { ViewResult } from "./resource";
import { MAX_SNAPSHOT_BATCH, snapshotsUrl, type SnapshotBatch, type SnapshotPayload } from "./snapshotShared";
import type { DataIssue } from "./types";

export type SnapState = RowState<SnapshotPayload, DataIssue>;

export const settleRows = (prev: Record<string, SnapState>, asked: string[], r: ViewResult<SnapshotBatch>) => settle<SnapshotPayload, DataIssue>(prev, asked, r);

export function useSnapshots(symbols: string[], enabled = true) {
  return useBatchRows<SnapshotPayload, DataIssue>(symbols, enabled, snapshotsUrl, MAX_SNAPSHOT_BATCH);
}
