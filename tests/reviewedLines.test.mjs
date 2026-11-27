// Run: npm test   (node's built-in test runner; Node strips the TypeScript types itself)
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReviewedLines, parseReviewedLines, applyReviewedLines, comesBackAfterReopening } from "../lib/reviewedLines.ts";
import { parseSrt, serializeSrt } from "../lib/srtUtils.ts";

const lines = (flags) => flags.map((r, i) => ({ id: i + 1, reviewed: r }));

test("format: ranges, single lines and none", () => {
  assert.equal(formatReviewedLines(lines([true, true, true, false, true, false])), "6:1-3,5");
  assert.equal(formatReviewedLines(lines([false, false])), "2:");
  assert.equal(formatReviewedLines([]), "0:");
  assert.equal(formatReviewedLines(lines([false, true, true])), "3:2-3");
});

test("parse gives back exactly what was formatted", () => {
  const flags = [true, false, true, true, false, false, true];
  const value = formatReviewedLines(lines(flags));
  const marks = parseReviewedLines(value, flags.length);
  assert.deepEqual([...marks].sort((a, b) => a - b), [0, 2, 3, 6]);
});

test("marks saved for a different number of lines are ignored, never misplaced", () => {
  assert.equal(parseReviewedLines("528:1-176", 527).size, 0);
  assert.equal(parseReviewedLines("528:1-176", 528).size, 176);
});

test("missing or malformed values give no marks", () => {
  for (const v of [null, undefined, "", "abc", "5:1-x", "5:0", "5:3-2", "5:6", "5:1-2-3"]) {
    assert.equal(parseReviewedLines(v, 5).size, 0, `value ${String(v)}`);
  }
});

test("apply sets the flag on the marked lines only and leaves the rest untouched", () => {
  const cues = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const out = applyReviewedLines(cues, "3:2");
  assert.equal(out[0].reviewed, undefined);
  assert.equal(out[1].reviewed, true);
  assert.equal(out[2].reviewed, undefined);
  assert.equal(applyReviewedLines(cues, "4:2"), cues, "does not fit → same array");
});

// ── Lines whose text was emptied ─────────────────────────────────────────────────────────────
// Saved, but skipped when the draft is reopened. They must not make every mark disappear.

const cue = (n, text, reviewed) => ({
  id: n, startTime: `00:00:${String(n % 60).padStart(2, "0")},000`, endTime: `00:00:${String(n % 60).padStart(2, "0")},500`,
  startMs: n * 1000, endMs: n * 1000 + 500, text, ...(reviewed ? { reviewed: true } : {}),
});
/** Save like the editor (draft + marks), then reopen like the editor. */
const saveAndReopen = (cues) => applyReviewedLines(parseSrt(serializeSrt(cues)), formatReviewedLines(cues));

test("which lines come back after reopening", () => {
  for (const t of ["a", "  a", "a\n\nb", "a\nb"]) assert.equal(comesBackAfterReopening({ text: t }), true, JSON.stringify(t));
  for (const t of ["", "   ", "\nlate text", "\r\nx", " \t "]) assert.equal(comesBackAfterReopening({ text: t }), false, JSON.stringify(t));
  assert.equal(comesBackAfterReopening({}), true, "no text field: counted");
  // The rule matches what parseSrt actually does
  for (const t of ["a", "", "   ", "\nlate text", "a\n\nb"]) {
    const back = parseSrt(serializeSrt([cue(1, "x"), cue(2, t), cue(3, "y")])).length;
    assert.equal(back === 3, comesBackAfterReopening({ text: t }), JSON.stringify(t));
  }
});

test("emptied lines are left out of the marks, so the marks still fit", () => {
  assert.equal(formatReviewedLines([{ text: "a", reviewed: true }, { text: "", reviewed: true }, { text: "c", reviewed: true }]), "2:1-2");
  assert.equal(formatReviewedLines([{ text: "a" }, { text: "  " }, { text: "c", reviewed: true }]), "2:2");
});

test("the reported case: emptying lines in Timeline Editor no longer wipes every mark after reopening", () => {
  // 722 lines, lines 1–468 reviewed, then the text of 11 short lines in that range is emptied
  const emptied = new Set([171, 204, 212, 214, 230, 264, 313, 405, 407, 408, 431]);
  const cues = Array.from({ length: 722 }, (_, i) => cue(i + 1, emptied.has(i + 1) ? "" : `line ${i + 1}`, i + 1 <= 468));
  const back = saveAndReopen(cues);
  assert.equal(back.length, 711, "the emptied lines are gone after reopening");
  assert.equal(back.filter((c) => c.reviewed).length, 468 - 11, "every other reviewed line keeps its mark");
  // …and on the right lines: everything up to "line 468", nothing after it
  assert.ok(back.every((c) => !!c.reviewed === (Number(c.text.split(" ")[1]) <= 468)));
});

test("marks also survive text that starts with a line break or is only spaces", () => {
  const cues = [cue(1, "a", true), cue(2, "\nb", true), cue(3, "   ", true), cue(4, "d", true), cue(5, "e")];
  const back = saveAndReopen(cues);
  assert.deepEqual(back.map((c) => [c.text, !!c.reviewed]), [["a", true], ["d", true], ["e", false]]);
});
