export function computeUnifiedDiff(
  filePath: string,
  beforeText: string,
  afterText: string,
): string {
  const beforeLines = beforeText.split('\n');
  const afterLines = afterText.split('\n');

  const lines: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const max = Math.max(beforeLines.length, afterLines.length);
  let hunkLines: string[] = [];
  let hunkStartA = 1;
  let hunkStartB = 1;
  let countA = 0;
  let countB = 0;

  const flushHunk = () => {
    if (hunkLines.length > 0) {
      lines.push(`@@ -${hunkStartA},${countA} +${hunkStartB},${countB} @@`);
      lines.push(...hunkLines);
      hunkLines = [];
      countA = 0;
      countB = 0;
    }
  };

  for (let i = 0; i < max; i++) {
    const a = beforeLines[i];
    const b = afterLines[i];
    if (a === b) {
      if (hunkLines.length > 0) {
        hunkLines.push(` ${a ?? ''}`);
        countA++;
        countB++;
        if (hunkLines.filter((l) => l.startsWith(' ')).length > 4) {
          flushHunk();
        }
      }
    } else {
      if (hunkLines.length === 0) {
        hunkStartA = i + 1;
        hunkStartB = i + 1;
      }
      if (a !== undefined) {
        hunkLines.push(`-${a}`);
        countA++;
      }
      if (b !== undefined) {
        hunkLines.push(`+${b}`);
        countB++;
      }
    }
  }
  flushHunk();

  return lines.length > 2 ? lines.join('\n') : '';
}
