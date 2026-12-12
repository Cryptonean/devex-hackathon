import type { ChapterNo } from "./beats";
import { chapter1 } from "./chapter1";
import { chapter2 } from "./chapter2";
import { chapter3 } from "./chapter3";
import { chapter4 } from "./chapter4";
import { chapter5 } from "./chapter5";
import type { ChapterModule } from "./types";
import "./chapters.css";

export const CHAPTER_MODULES: Record<ChapterNo, ChapterModule> = {
  1: chapter1,
  2: chapter2,
  3: chapter3,
  4: chapter4,
  5: chapter5,
};
