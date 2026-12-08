# prompt-bar

> Fork of [liamtoo/prompt-bar](https://github.com/liamtoo/prompt-bar) with a restyled bar: gradient rings in one palette, a cache ring that drains and shifts colour as it cools (pulsing near cold), and a warning chip plus pulsing halo when the 5h or 7d limit passes 80%. Pulses respect reduced-motion.

A Claude Code mod: one bar above the prompt box with rings for context window, 5-hour and 7-day usage, prompt cache warmth (minutes left, or cold), and a Master prompt button that rewrites your draft in place (with Undo). The bar makes no model calls; only a Master prompt press does.

Needs Claude Code 2.1.335 or newer (`claude update`).

## Install

At the prompt of a terminal Claude Code session:

    /plugin install prompt-bar --marketplace routerjoe/prompt-bar

Or from a shell:

    claude plugin install prompt-bar --marketplace routerjoe/prompt-bar

Answer `y` to add the marketplace, pick the user scope, then start a new session.

In the Desktop app the bar shows once the session's first message is sent.
