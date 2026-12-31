import { ToolCall, ToolDefinition } from '../types.js';

export interface ParsedActionsResult {
  toolCalls: ToolCall[];
  malformedErrors: string[];
  cleanedText: string;
}

/**
 * Scans `text` for balanced `{...}` JSON objects starting with `"tool"` or `"name"`,
 * properly respecting string literals and escaped characters so nested `{}` inside
 * CSS/JS/HTML payloads never truncate the JSON.
 */
function extractBalancedJsonRanges(text: string): Array<{ start: number; end: number; json: string }> {
  const ranges: Array<{ start: number; end: number; json: string }> = [];
  let i = 0;

  while (i < text.length) {
    if (text[i] === '{') {
      const start = i;
      let depth = 0;
      let inString = false;
      let escaped = false;
      let j = i;

      while (j < text.length) {
        const ch = text[j];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
        } else {
          if (ch === '"') {
            inString = true;
          } else if (ch === '{') {
            depth++;
          } else if (ch === '}') {
            depth--;
            if (depth === 0) {
              const slice = text.slice(start, j + 1);
              if (/^\{\s*"(?:tool|name)"\s*:/.test(slice)) {
                ranges.push({ start, end: j + 1, json: slice });
              }
              i = j;
              break;
            }
          }
        }
        j++;
      }
    }
    i++;
  }

  return ranges;
}

/**
 * Extracts structured `<nexora_action>{"tool":"...","arguments":{...}}</nexora_action>`
 * or standalone JSON tool envelopes `{"name":"...","arguments":{...}}` when a local model
 * does not emit native `tool_calls`. Never parses arbitrary non-tool code blocks.
 */
export function parseStructuredActions(
  text: string,
  availableTools: ToolDefinition[],
): ParsedActionsResult {
  const toolMap = new Map(availableTools.map((t) => [t.name, t]));
  const toolCalls: ToolCall[] = [];
  const malformedErrors: string[] = [];
  let cleanedText = text;
  let seq = 0;

  const tryAccept = (rawJson: string): boolean => {
    let parsed: { tool?: unknown; name?: unknown; arguments?: unknown; args?: unknown };
    try {
      parsed = JSON.parse(rawJson.trim());
    } catch (err) {
      malformedErrors.push(`Malformed JSON in tool action: ${(err as Error).message}`);
      return false;
    }

    const toolName =
      typeof parsed.tool === 'string'
        ? parsed.tool
        : typeof parsed.name === 'string'
          ? parsed.name
          : '';

    if (!toolName) {
      malformedErrors.push('Action JSON missing "tool" or "name" field.');
      return false;
    }

    const def = toolMap.get(toolName);
    if (!def) {
      malformedErrors.push(`Unsupported or unavailable tool "${toolName}" in current mode.`);
      return false;
    }

    const rawArgs = (parsed.arguments ?? parsed.args ?? {}) as Record<string, unknown>;
    if (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
      malformedErrors.push(`Tool "${toolName}" arguments must be a JSON object.`);
      return false;
    }

    const missingReq = (def.parameters.required || []).filter(
      (reqKey) => rawArgs[reqKey] === undefined || rawArgs[reqKey] === null || rawArgs[reqKey] === '',
    );
    if (missingReq.length > 0) {
      malformedErrors.push(`Tool "${toolName}" missing required argument(s): ${missingReq.join(', ')}`);
      return false;
    }

    toolCalls.push({
      id: `sa_${Date.now()}_${++seq}`,
      name: toolName,
      arguments: rawArgs,
    });
    return true;
  };

  // 1. Primary explicit <nexora_action>...</nexora_action> blocks
  const tagRegex = /<nexora_action>\s*([\s\S]*?)\s*<\/nexora_action>/gi;
  cleanedText = cleanedText.replace(tagRegex, (_full, inner) => {
    tryAccept(inner);
    return '';
  });

  // 2. Fallback: balanced JSON tool objects (inside ```json blocks or standalone)
  if (toolCalls.length === 0 && malformedErrors.length === 0) {
    const ranges = extractBalancedJsonRanges(cleanedText);
    if (ranges.length > 0) {
      // Remove matched JSON blocks from cleanedText (and empty ```json fences)
      let next = '';
      let cursor = 0;
      for (const r of ranges) {
        tryAccept(r.json);
        next += cleanedText.slice(cursor, r.start);
        cursor = r.end;
      }
      next += cleanedText.slice(cursor);
      cleanedText = next.replace(/```(?:json)?\s*```/gi, '');
    }
  }

  return {
    toolCalls,
    malformedErrors,
    cleanedText: cleanedText.replace(/\n{3,}/g, '\n\n').trim(),
  };
}

export function validateNativeToolCall(
  call: ToolCall,
  availableTools: ToolDefinition[],
): string | null {
  const def = availableTools.find((t) => t.name === call.name);
  if (!def) return `Tool "${call.name}" is not available in the current mode.`;
  const missingReq = (def.parameters.required || []).filter(
    (k) => call.arguments[k] === undefined || call.arguments[k] === null || call.arguments[k] === '',
  );
  if (missingReq.length > 0) {
    return `Tool "${call.name}" missing required argument(s): ${missingReq.join(', ')}`;
  }
  return null;
}
