---
title: Installation
description: "Install Bloom with Homebrew or from source on macOS or Linux, verify the installation, and open your config."
order: 2
group: Getting started
---

## Install

### Homebrew

The [Bloom tap](https://github.com/proudhAteR/homebrew-tap) provides Bloom on macOS and Linux. Use the full formula name to avoid an unrelated cask. Review the [formula](https://github.com/proudhAteR/homebrew-tap/blob/main/Formula/bloom.rb) before trusting it. Skip the second command if your Homebrew version predates `brew trust`.

```sh
brew tap proudhater/tap
brew trust --formula proudhater/tap/bloom
brew install proudhater/tap/bloom
bloom --version
```

Run `brew info proudhater/tap/bloom` to see which version the tap offers. Homebrew handles any build dependencies automatically.

If you previously installed from source, run `type -a bloom` to check for an older copy earlier in your PATH.

### From source

Install Git and [Bun](https://bun.com) first. In a terminal, switch to the directory where you want to keep the Bloom source code and run the following commands.

```sh
git clone --branch main https://github.com/proudhAteR/bloom.git &&
  cd bloom &&
  ./install.sh
```

The script installs dependencies from `bun.lock`, builds `dist/bloom`, and copies it to `~/.bun/bin/bloom` or `$BUN_INSTALL/bin/bloom` if you set `BUN_INSTALL`. No sudo is needed.

If your shell cannot find Bloom, add this line to your shell profile and run it in your current terminal.

```sh
export PATH="${BUN_INSTALL:-$HOME/.bun}/bin:$PATH"
```

If you previously installed Bloom in `~/.local/bin`, use `command -v bloom` to check which copy runs.

## Verify

Check which executable your shell finds, then open the command menu.

```sh
command -v bloom
bloom
```

The menu includes the Bloom banner in terminals at least 60 columns wide. You can also run `bloom --help` or `bloom --version`. None of these commands creates a config file.

## First run

Run this command to open `~/.config/bloom/config.json` in your editor.

```sh
bloom edit
```

If you haven’t set `VISUAL` or `EDITOR`, specify an installed editor, such as `bloom edit -e nano`.

The first time you run `edit`, `peek`, or `apply`, Bloom creates a missing config from its bundled template. The starter petal is blank, so applying it won’t update any apps. [Link an app](./configuration.md#petals) inline in `config.json` or in a file under `~/.config/bloom/petals/` before your first apply.

## Uninstalling with Homebrew

```sh
brew uninstall proudhater/tap/bloom
```

## Updating

For Homebrew installations, run the following commands.

```sh
brew update
brew upgrade proudhater/tap/bloom
```

For source installations, run the update from the Bloom source directory you cloned earlier.

```sh
git pull --ff-only && ./install.sh
```

The installer replaces the executable and leaves your existing config in place. Bloom is still under active development, so config formats may change between updates and there is no automatic migration yet. Check the current [Configuration](./configuration.md) guide after updating.
