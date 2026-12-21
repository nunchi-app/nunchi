# Two-phone mode: design draft

Status: draft v1, 2026-12-21, with the owner's decisions of the same day (§12). Not stress-tested yet. Steps 1 and 2 are
built; the check on real phones (end of step 2) is next.
Repos: nunchi (the PWA) and nunchi-ears (the relay, §4).

## 0. Summary

Each person reads and types on their own phone, in the same conversation. The family member scans a QR code on the
owner's phone and their half of the table opens on their own phone, in Korean, with nothing to set up.

- **The owner's phone stays in charge.** It holds the keys, the conversation and the translation queue. A guest phone
  only shows the family's half and sends back what is typed on it.
- **The Mac passes messages along.** nunchi-ears already has a tunnel, a token and a QR code. It gets a second,
  very small job: forward sealed messages between the phones.
- **Only the phones can read the messages.** The key travels in the QR code. The Mac's relay and the tunnel see
  sealed bytes, so the relay can move somewhere else later without a new privacy promise.

One shared phone stays the default and does not change.

## 1. Problem

On one phone, whoever writes must hold the bottom, so every typed reply means turning the phone. The person across
the table reads from a distance, rotated, on half a screen. With more than two people, only one can read well.
Listen mode removed most of the typing, not the reading problem.

Two phones fix both. The market offers little here: Microsoft Translator's shared conversation was the well-known
example, and WhistleOut and an app changelog say it was retired in 2026 (not confirmed on a Microsoft page).

## 2. Goals and non-goals

Goals
1. From scan to reading in 10 s or less. No typing, no permission prompt, no account, no English on the guest phone.
2. No key ever leaves the owner's phone. The relay and the tunnel cannot read a message.
3. A connection lost for a minute loses nothing and shows nothing twice.
4. A line appears on the guest phone at most 0.3 s (p50) after the owner's phone shows it, through the tunnel.
5. With no guest phone, nothing changes: same screens, same storage, same network traffic.

Non-goals: chat between people who are not together, more than one guest language, guest accounts or history,
the guest phone's microphone (§11), working without the Mac (§11).

## 3. Who does what

```
 owner's phone (host)                Mac: nunchi-ears              guest phone(s)
 keys, conversation,   ── sealed ──▶ /room: forwards bytes, ──▶    shows the family's half,
 queue, DeepSeek       ◀── sealed ── reads and keeps nothing ◀──   sends typed text
        │                                   ▲
        └────────── audio, captions ────────┘  Listen mode, unchanged, its own connection
```

The host owns the truth. A guest phone never translates, never decides the order, and can be reloaded at any time:
it gets the current view again. Two copies of the conversation never have to be merged.

The code already has the right place to cut. `app.ts` draws the family's half through five calls on a `Pane`:
`configure`, `render`, `update`, `renderLive` and `setListen`. Their arguments are plain data. A **remote half**
takes the same calls and sends them; the guest page replays them on a real `Pane`. Bubbles, live captions, colours
and Korean strings are the same code on both phones.

## 4. The relay (nunchi-ears)

A second WebSocket path, `/room`, on the same port and tunnel. It never touches the pipeline.

First frame, JSON, within 5 s:
- host: `{"type":"host","token":"…","room":"<id>"}` → `{"type":"room","guests":[1,2]}`
- guest: `{"type":"guest","room":"<id>"}` → `{"type":"room","host":true}`

Then:
- **Text frames** are for the relay: `ping`/`pong` as today, `{"type":"guest","id":3,"online":true}` to the host,
  `{"type":"host","online":false}` to the guests, and `{"type":"end"}` from the host.
- **Binary frames** are sealed messages. The host puts one byte in front: a guest's number, or 0 for everyone. The
  relay removes it. On the way back the relay puts the guest's number in front.
- **Errors**, then close: `auth`, `no_room`, `ended`, `full`, `replaced`, `bad_request`.

Rules
- One room at a time. A host with the token and the same id takes over after a reconnect, and the guests stay.
  A new id ends the old room. Ended ids are remembered until the server stops, so a late guest is told `ended`.
- At most 8 guest phones, frames up to 64 KB as today.
- Sealed messages are never parsed, logged or stored, also not under `--record`.
- Each guest has a bounded outbox (1 MB). A phone that falls behind is disconnected and gets a fresh view when it
  returns. (Today's `Connection` outbox has no limit; that is fine for captions, not for a phone in a pocket.)
- **A wrong room id never counts as a failed login.** The login lock is shared by everyone behind the tunnel. Tried
  on today's server: six wrong tokens lock the owner out of Listen for a minute. A forgotten guest tab that keeps
  retrying must not be able to do that. Room ids have 128 bits, so guessing needs no lock.
- **Guests never get the pairing token.** Tried on today's server: a second client with the token takes the
  microphone session away from the owner (`replaced`). It could also rename and forget voices.

An older nunchi-ears answers `/room` with `bad_request: expected hello` and leaves the owner's session alone (tried),
so the PWA can say "Update nunchi-ears on your Mac".

## 5. The link and the key

`https://nunchi-app.github.io/nunchi/#join=<tunnel host>&key=<43 characters>&lang=ko`

- `key` is 32 random bytes made on the owner's phone. HKDF-SHA-256 turns it into the room id and two AES-256-GCM
  keys, one per direction. The relay learns only the id.
- The part after `#` is never sent to a web server. The guest page removes it from the address bar at once and keeps
  it in `sessionStorage`, so a reload works and closing the tab forgets it.
- `lang` lets the page speak Korean before the connection is up.
- Every sealed message has a fresh random nonce, the sender's session id and a counter. A message whose counter is
  not higher than the last one of its session is ignored, so replays and duplicates do nothing. A page that was just
  reloaded has no memory of old counters: until it hears newer ones, a dishonest relay could show it an old view.
- WebCrypto does all of this in every browser the PWA supports, with no library. Sealing a 200-character message
  took 0.06 ms in Node here.

**QR code.** The link is 126 to 166 characters, which is QR version 8 or 9 at level M (49 to 53 modules), easy to scan
from a phone screen. The Mac must not draw it, because it would see the key. The PWA has no runtime
dependencies, so it gets a small encoder of its own (byte mode, level M, versions 7 to 10), checked in tests by
decoding its output with a dev-only library and against the output of another encoder.

**Share link.** The same link can be sent through the phone's share sheet, for example to KakaoTalk. It stays in that
chat, so it must stop working: a room ends when the owner ends it, and the owner's phone ends it by itself after
12 hours.

**Anyone who sees the code can join.** The owner's phone says when a phone joins and always shows how many are
connected. "End" removes everyone.

## 6. Messages between the phones

Sealed JSON; `view` carries `v: 1`.

| From | Message | Meaning |
|---|---|---|
| host | `view` | Start over: languages, listen state, live captions, and how many messages follow |
| host | `messages` | A batch of finished and waiting messages, after `view`; each has its speaker's label |
| host | `message` | One message changed; with `stream`, the translation so far |
| host | `live` | All live captions, replacing the previous ones |
| host | `listen`, `away` | Listen state; the owner's phone went to the background or came back |
| guest | `join` | Asks for `view`: after connecting, and whenever the owner's phone comes back |
| guest | `say` | `{id, text}`: a typed message |
| guest | `retry` | `{id}`: try a failed translation again |

- **Only what was said after the room opened.** The conversation on the owner's phone survives restarts, so it can
  hold an earlier evening. A guest phone gets the messages since the room opened, at most the last 50.
- **Size.** 50 messages of 60 Hangul characters are 21 KB, 50 of 200 are 54 KB, and one message at the longest typed
  length is 12 KB (measured). Batches are filled up to 48 KB, under the relay's 64 KB.
- **Streaming.** At most 10 updates a second per message and for live captions; only the newest text is sent.
- **Not sent:** keys, addresses, the scene, the word list, speaker keys' stored names other than the labels in use,
  and the technical detail of an error. The guest page already words errors neutrally.
- **Clearing and merging.** After "Clear conversation" everything new is shared. A new sentence never joins a message from
  before the room opened, or guests would miss it. If a reloaded page no longer has the message the room began after,
  it shares only what comes next.
- **The host trusts nothing it receives.** `say` always becomes a message from side B, whatever it claims. The id must
  look like ours, the text is trimmed and cut to 2,000 characters, and a guest can send at most 30 messages a minute, since
  every one costs the owner a translation. `retry` works only for messages that failed for a reason a guest may retry.

## 7. When the connection breaks

| Event | Owner's phone | Guest phone |
|---|---|---|
| Guest phone locks or loses the network | count goes down | on return: reconnect, `join`, a fresh view |
| Owner's phone locks or changes app | on return: reconnect; every guest asks for a fresh `view` | "waiting for the other phone" at once (`away`), or after 45 s without a ping |
| Typed text while disconnected | no change | shown as "not sent yet", kept, sent again with the same id |
| The same `say` arrives twice | ignored by id, the message is sent back | "not sent yet" disappears |
| Owner's page reloads | the room (key, start, address) is kept in `localStorage` and continues | waits |
| nunchi-ears restarts | the tunnel has a new address: scan it again, then show a new code | waits, then must scan again |
| Owner presses End | room closed, key deleted | "the conversation has ended", the page forgets everything but its language, so a tab that the browser reloads later does not open the owner's setup page |

Reconnects use Listen's waits (1, 2, 4, 8, 8 s), but keep trying every 8 s. After five failed attempts the guest page
suggests scanning again. When a page becomes visible it reconnects at once, or gives an open connection 4 s to answer.

**An attempt that does not open within 10 s is given up and tried again.** WebKit bug 308073 (reported on iOS 26.3) describes a
new WebSocket that stays in "connecting" after the app returns from the background, with no event at all.

Listen had neither this limit nor a check that its pings are answered, and showed "Listening" in both cases. Both were
fixed before this design is built; `src/listen/socket.ts` has the shared part the room connection uses too.

## 8. What people see

**Owner.** A phone button on the seam, shown only when a nunchi-ears address is saved. It opens a sheet with
the QR code, "Share link", the number of connected phones, and "End". While a room is open the button carries that number.

When the first guest phone joins, the family's half folds away and the owner's half fills the screen. A button on the
seam brings the half back, for example for a grandparent without a phone. It does not come back by itself when a guest phone
drops for a moment, so the screen never jumps mid-sentence.

**Guest.** The whole screen is the celadon half, upright, with the text box at the bottom: live captions, translations with the
original underneath, the listening and recording marks. One extra control: text size. There are no settings, no microphone
button and no speaker renaming. The screen stays on while the page is open.

New strings for each language, to be checked by a native speaker:

| Meaning | Korean draft |
|---|---|
| Connecting | 연결하는 중이에요… |
| Waiting for the owner's phone | 상대방 휴대폰을 기다리고 있어요 |
| Not sent yet | 아직 못 보냈어요. 연결되면 보낼게요. |
| Ended | 대화가 끝났어요. 이 화면은 닫으셔도 돼요. |

**A guest who has Nunchi too.** The guest page never reads or writes that phone's own settings and conversation.

## 9. Alternatives

| Option | For | Against | Decision |
|---|---|---|---|
| **Relay in nunchi-ears** | Exists today: tunnel, token, pairing. No new service, no cost, no operator | Needs the Mac running, also for typing only. New address after each restart | **First** |
| Hosted relay (a Cloudflare Worker with a Durable Object) | Works without the Mac, fixed address. The free plan is listed as 100,000 requests a day, with 20 incoming WebSocket messages counted as one | Someone must run it, pay for it and handle abuse. Nunchi says "there is no server" | Later, self-hosted, same protocol |
| Direct connection (WebRTC) | No relay for the messages | The phones still need a way to find each other: either a second scan with the owner's camera, or a server. Different networks often need a TURN relay | No |
| Public message services (Nostr, MQTT brokers) | Free, no Mac | A stranger's server at dinner, no promise that it is up | No |
| Guest phone translates by itself | Owner's phone may lock | The key would be on a guest's phone; two conversations to merge | No |

## 10. Risks

1. **Two connections from the owner's iPhone to one address.** Listen and the room are two WebSockets to the same tunnel
   host. WebKit bug 302561 (reported on iOS 26.1 with iCloud Private Relay on) says a second one to the same IP and port never
   opens; whether it is fixed is unclear. **This is checked on real phones before typing is built (§11, step 2).** If
   it fails, room messages travel inside the Listen connection while Listen is on.
2. **The owner's phone is now in a hand, not in the middle of the table.** The microphone may hear the family less well. Needs
   a real dinner to judge; the phone can stay on the table with the family's half folded away.
3. **The owner's phone must stay open.** iOS stops pages in the background. The guest sees why nothing arrives.
4. **KakaoTalk opens links in its own browser.** Reconnecting and keeping the screen on are untested there.
5. **Quick tunnels have no uptime promise** and are listed with a limit of 200 requests in flight. Nine connections
   are far below that.
6. **Tampering.** The relay can drop or delay messages but not read or change them. Someone who photographs the QR code can read
   and write until the owner ends the room.

Cloudflare, WebKit and Microsoft facts above come from search results; their pages could not be opened from the
environment this was written in. The checks marked "tried" and "measured" were run on 2026-12-21.

## 11. Steps

| # | Repo | Work | Done when |
|---|---|---|---|
| 1 | nunchi-ears | `/room` relay: join, forward, limits, end | **Built 2026-12-21.** Tests with real sockets: two guests, host reconnect, full room, slow guest, six wrong rooms do not lock Listen, Listen's own tests unchanged |
| 2 | nunchi | Sealing, link, QR code, room connection, remote half, guest page **for reading only** | **Built 2026-12-21:** tests, plus a browser test with two pages and the real relay (Chromium on one computer: scan to view 0.1 s, a line reaches the guest page p50 4 ms and p95 96 ms after the owner's page shows it). `retry` came with this step. **Still open, a check on real phones:** Listen and room together on the owner's iPhone with Private Relay on and off, lock and unlock on both, a link opened from KakaoTalk, delay measured through the tunnel |
| 3 | nunchi | Typing on the guest phone: `say`, "not sent yet", limits. Folding the family's half | Tests: lost connection during typing, duplicate and forged messages, more than 30 a minute |
| 4 | both | README, privacy section, roadmap | |

Every step ships on its own. After step 2 a family member can already follow the dinner on their own phone.

Later, each with its own design:
- **Names for guest phones**, so a typed line says who wrote it. The speaker chips and `[B:Name→…]` tags already
  support this; until then typed lines have no name, as today.
- **The guest phone as a second microphone**, closer to the family. It needs a permission prompt, everyone's
  consent and a pipeline that hears two streams, which nunchi-ears cannot do today.
- **A relay you host yourself**, for dinners without the Mac.

## 12. Decisions (the owner, 2026-12-21)

1. **Two-phone mode needs the Mac running**, also for typing only. A hosted relay would mean running a service and dropping
   "there is no server".
2. **The owner's half fills the screen when a guest phone joins**, with a button to bring the family's half back.
3. **A guest phone sees only what was said after the room opened.** The owner's phone may still hold an earlier evening.

## Sources

- Quick tunnel limits: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/
- Durable Objects pricing: https://developers.cloudflare.com/durable-objects/platform/pricing/
- WebSockets through Cloudflare: https://developers.cloudflare.com/network/websockets/
- WebKit 308073: https://bugs.webkit.org/show_bug.cgi?id=308073 · WebKit 302561: https://bugs.webkit.org/show_bug.cgi?id=302561
- WebRTC and local addresses: https://datatracker.ietf.org/doc/html/draft-ietf-mmusic-mdns-ice-candidates
- Microsoft Translator: https://www.whistleout.com/CellPhones/Guides/is-microsoft-translator-worth-downloading
