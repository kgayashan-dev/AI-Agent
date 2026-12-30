const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/(sk-[a-zA-Z0-9]{20,})/g, '[REDACTED_API_KEY]'],
  [/(ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})/g, '[REDACTED_GITHUB_TOKEN]'],
  [/(AKIA[0-9A-Z]{16})/g, '[REDACTED_AWS_KEY]'],
  [/(Bearer\s+[a-zA-Z0-9._\-]{16,})/gi, 'Bearer [REDACTED_TOKEN]'],
  [/((?:password|passwd|pwd|secret|api_key|apikey|token|connectionstring)\s*[:=]\s*['"]?)([^\s'";\n]{4,})/gi, '$1[REDACTED]'],
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function wrapUntrustedContent(source: string, content: string): string {
  const sanitized = redactSecrets(content);
  return `<untrusted_data source="${source}">\n${sanitized}\n</untrusted_data>`;
}
