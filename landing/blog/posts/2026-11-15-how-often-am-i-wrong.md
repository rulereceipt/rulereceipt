---
title: "How often is it wrong?"
description: "A rule-checker that accuses you wrongly is worse than none. Here's how I measure false FAILs on real rules files — with the method you can rerun, not a number to take on faith."
date: 2026-11-15
chapter: "Chapter 5 — How often am I wrong"
slug: how-often-am-i-wrong
draft: true
ogImage: /media/rulereceipt-3-catches-poster.png
---

<!-- DRAFT — outline + real evidence. Not for publish until reviewed. -->

## The pain
Any checker's real question isn't "what can it catch" — it's "how often does it cry wolf." A false FAIL on your own correct work and you stop trusting it by Tuesday.

## What RuleReceipt does
Measures its own false-FAIL behaviour against corpora you can rerun, and shows the method instead of asking for trust:
- Run it yourself: `npm run benchmark` puts every frozen, committed corpus through the real checkers — no setup, no network — and you read the verdict your own run prints.
- On real third-party rules files run against real sessions, every FAIL it found was hand-checked: a real action (a real push to `main`, an actual `.env` edit) matched against a rule from a *different* project — a rule-scope limit, not a misread.

## Honesty note
The remaining hits are mechanically-correct ("you did push to main") on sessions where that was fine for that project — a rule-scope limitation, not a misread. Every verdict is a quoted line you can check; the check never says "you lied" when the evidence doesn't settle it.

## CTA
`npx rulereceipt check` · [rulereceipt.dev](https://rulereceipt.dev)
