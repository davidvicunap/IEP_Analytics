"use client";

// Whether single keys do anything on this device.
import { createJsonStore, useJsonStore } from "./localStore";

const keysStore = createJsonStore<boolean>("iep.keys", (raw) => raw !== false, true);

/** Single-key shortcuts (←, 1, a letter): on unless switched off in the list of shortcuts (WCAG 2.1.4). */
export function useKeysOn(): [boolean, (on: boolean) => void] {
  return [useJsonStore(keysStore), keysStore.write];
}
export const keysOn = () => keysStore.read();
