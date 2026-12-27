"use client";

import { parseBoards, type Board } from "./boards";
import { createJsonStore, useJsonStore } from "./localStore";

/** Your boards, in this browser and on your account (see prefs.ts). */
export const boardsStore = createJsonStore<Board[]>("iep.boards.v1", parseBoards, [], "boards");
export const useBoards = (): Board[] => useJsonStore(boardsStore);
