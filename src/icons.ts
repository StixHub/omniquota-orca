const icons = new Map([
  ['opencode-go', 'docs/assets/providers/opencode.png'],
  ['codex', 'docs/assets/providers/codex.png'],
  ['claude', 'docs/assets/providers/claude.png'],
  ['antigravity', 'docs/assets/providers/antigravity.png'],
])

export function providerIcon(provider: string): string | undefined {
  return icons.get(provider.trim().toLowerCase())
}
