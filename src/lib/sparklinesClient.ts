"use client";

// Browser side of the hub's 3-month lines: the whole list in one request, each row on its own.
import { useBatchRows, type RowState } from "./batchRows";
import { MAX_SPARK_BATCH, sparklinesUrl, type Spark, type SparkIssue } from "./sparklines";

export type SparkState = RowState<Spark, SparkIssue>;

export function useSparklines(symbols: string[], enabled = true) {
  return useBatchRows<Spark, SparkIssue>(symbols, enabled, sparklinesUrl, MAX_SPARK_BATCH);
}
