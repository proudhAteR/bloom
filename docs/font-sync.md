---
title: Try font syncing with Zed and Ghostty
description: "Apply one font setting to two disposable app configs, then inspect what changed and what Bloom backed up."
order: 12
group: Guides
---

Zed calls its editor font `buffer_font_family`; Ghostty calls its terminal font
`font-family`. This exercise maps the same Bloom value, `font.face`, to both
keys. You need [Bloom on your PATH](./installation.md), but you don't need Zed,
Ghostty or the example fonts installed. You'll inspect files, not change the
font in a running app.

Paste this block into Bash on Linux or macOS. The parentheses keep the temporary
home and temp directory out of your current shell. That isolates **both** the
example settings and Bloom's backups from your real ones.

```bash
(
  set -eu
  demo=$(mktemp -d "${TMPDIR:-/tmp}/bloom-fonts.XXXXXXXX")
  trap 'rm -rf "$demo"' EXIT
  export HOME="$demo/home" TMPDIR="$demo/tmp"

  mkdir -p "$HOME/.config/bloom" "$HOME/.config/zed" "$HOME/.config/ghostty" "$TMPDIR"
  zed="$HOME/.config/zed/settings.json"
  ghostty="$HOME/.config/ghostty/config.ghostty"
  printf '%s\n' '{"buffer_font_family": "Menlo"}' > "$zed"
  printf '%s\n' 'font-family = Fira Code' > "$ghostty"

  cat > "$HOME/.config/bloom/config.json" <<'JSON'
{
  "font": { "face": "JetBrains Mono", "size": 13 },
  "petals": [
    {
      "name": "zed", "path": "~/.config/zed/settings.json", "format": "json",
      "mappings": [{ "from": "font.face", "to": "buffer_font_family" }]
    },
    {
      "name": "ghostty", "path": "~/.config/ghostty/config.ghostty", "format": "ghostty",
      "mappings": [{ "from": "font.face", "to": "font-family" }]
    }
  ]
}
JSON

  show_files() {
    printf '\n%s\n' "$1"
    cat "$zed" "$ghostty"
  }

  show_files 'Before'
  bloom apply
  show_files 'After apply'
  bloom apply -f 'Iosevka'
  show_files 'After the override'

  printf '\nPrevious files, saved before the override:\n'
  backups="$TMPDIR/bloom-$(id -u)"
  cat "$backups/zed/previous.json" "$backups/ghostty/previous.ghostty"
)
```

The output below shows the Zed file first and the Ghostty file second. Each
successful `bloom apply` also prints `Applied 2 petals.` when both input and
output are terminals. If either is redirected, those two summary lines are omitted.

```text
Before
{"buffer_font_family": "Menlo"}
font-family = Fira Code
Applied 2 petals.

After apply
{"buffer_font_family": "JetBrains Mono"}
font-family = JetBrains Mono
Applied 2 petals.

After the override
{"buffer_font_family": "Iosevka"}
font-family = Iosevka

Previous files, saved before the override:
{"buffer_font_family": "JetBrains Mono"}
font-family = JetBrains Mono
```

The first apply reads the shared value from Bloom. The second changes the saved
`font.face` **and** both app files. Its backups hold the JetBrains Mono files,
not the Menlo and Fira Code originals: Bloom keeps the
[previous bytes for each petal](./how-apply-works.md#backups), not a history of
every change. The block removes its temporary tree when it exits.
