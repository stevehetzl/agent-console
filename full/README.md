# Full chat's gate

The console's Chat is to become as able as Claude Code in a terminal on the owner's Mac mini. That needs
more protection than the read-only chat (`bridge/`), so it gets a service and a page of its own. **So far
there is only the gate:** a page that locks and unlocks. No Claude runs behind it yet.

```
console page ── frame ──▶ tailscale serve :8444 ──▶ 127.0.0.1:8790 gate
```

## What it holds to

- **The console's page isn't trusted.** The gate serves its own page from its own address, and the console
  only frames it, so the browser keeps the console from reading it or typing in it. The page listens to
  no message from the console, and no other site may frame it.
- **Unlocking takes a passkey** with the person verified (Touch ID, Face ID), in a window of its own that
  nothing can frame. The passkey's reply must name this exact address, port included, as other services on
  the same Mac share its domain.
- **An unlock** is for one device, one at a time. It ends after 30 minutes without use, after 8 hours, on
  **Lock now** from any listed device, and when the gate restarts.
- **Adding a passkey** takes a code made on the mini: 10 minutes, five tries, one passkey.
- **Only the owner's Tailscale login on a listed device** reaches it at all. A program on the mini itself can
  fake both, by connecting to the port directly; the passkey is what stops it.
- **The log** (`log.jsonl`) has every start, unlock, refusal, new passkey and lock, by hand or by time (the same
  request turned away again within ten minutes is logged once). Each line holds the hash
  of the one before, so a changed line shows, and the gate says so when it starts. Someone who can write the
  whole file can still make a new one: a copy off the mini is to come.
- **It has no dependencies**, and the mini never updates it by itself. A PR that touches `full/` waits for the owner.

## Set it up on the mini

1. `full/.env` (gitignored):

    ```
    FULL_OWNER=<Tailscale login>
    FULL_ORIGIN=https://<the mini's name>.ts.net:8444
    FULL_DEVICES=macbook=100.x.y.z,iphone=100.x.y.z
    FULL_NOTIFY=<a program that is given one line of text, optional>
    ```

    The addresses are in `tailscale status`. Also: `FULL_CONSOLES` (who may frame the page), `FULL_PORT`,
    `FULL_DATA` (default `~/.console-full`).

2. `pm2 start full/ecosystem.config.cjs`, then `pm2 save`.
3. `tailscale serve --bg --https=8444 http://127.0.0.1:8790`
4. `node full/new-passkey-code.mjs`, and enter the code at `/unlock`.

To take an update: look at what changed in `full/`, `git pull`, then `pm2 restart console-full`.

A lost passkey: remove it from `~/.console-full/passkeys.json`, then restart.
