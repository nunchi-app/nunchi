# Nunchi — Concept Brief

> 눈치 (*nunchi*): the Korean art of sensing the room — reading context, mood and
> what is left unsaid. A translator that keeps the context.

## Problem

A Turkish/English speaker wants to talk fluently with a Korean-speaking family
(their partner's parents) at the dinner table. Generic translators translate one
sentence at a time: they lose who "he" is, flip politeness levels, and answer
questions instead of translating them. Korean honorifics make this worse —
speaking to a partner's parents in casual Korean is a real social mistake.

## Users

- **Owner** (side A): holds the phone, speaks Turkish or English, sets the app up.
- **Guest(s)** (side B): sit across the table, speak Korean, may be older, never
  touch settings. Their half of the screen must be fully in Korean.
- **Anyone else** (open source): any pair of languages, own API key.

## v1 scope (agreed)

- Text only, one shared phone lying on the table.
- Screen split in two halves. Top half is rotated 180° so the person across the
  table reads it upright. Each half shows the conversation in its own language
  and has its own input box.
- AI translation through DeepSeek (OpenAI-compatible API), using the recent
  conversation and a free-text "scene" note (who is talking to whom) as context.
- Streams the translation as it arrives so it feels instant.
- Installable from the browser (PWA). No app store, no server.
- Apache-2.0, public GitHub repo, hosted free on GitHub Pages.

## Non-goals for v1

- Voice in/out (v2: the phone keyboard's dictation mic already works as a stopgap).
- Two separate phones / remote chat (needs a sync backend).
- Accounts, server, analytics, offline translation.

## Key decisions

| Decision | Choice | Why |
|---|---|---|
| Hosting | Static site on GitHub Pages | Free, zero ops, anyone can fork |
| API key | Bring-your-own-key, stored only on the device | No server to hold secrets; DeepSeek allows browser CORS (verified 2026-11-29: preflight returns `access-control-allow-origin` echoing the origin) |
| Provider | DeepSeek by default, any OpenAI-compatible base URL + model | Owner already has DeepSeek; others can plug in their own |
| Context | Rolling window of recent turns (original + translation) + scene note | Keeps pronouns, names, register consistent |
| Stack | Vite + TypeScript, no UI framework, no runtime deps | Small, fast on phones, easy to contribute to |
| Name | Nunchi | Context-sensing, Korean, short, repo name free |
