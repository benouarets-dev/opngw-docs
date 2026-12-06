---
title: Calls and meetings
description: Video, voice and data in your application through opngw's SFU, compatible with Cloudflare Realtime SFU, and meetings like RealtimeKit with a realtime binding and client kits.
updated: 2026-12-06
audience: developers
tags: [realtime, webrtc, sfu, meetings, calls, bindings, sdk]
---

opngw runs a selective forwarding unit (SFU) on its media nodes. Every participant sends its
tracks once and receives the tracks it asks for. Two levels are available
([ADR-0155](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0155-webrtc-sfu-on-media-nodes.md),
[ADR-0156](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0156-meetings-and-the-realtime-binding.md)):

- **The SFU API**, the same as Cloudflare Realtime SFU: apps, sessions and tracks.
- **Meetings**, like Cloudflare RealtimeKit: meetings, presets (roles) and participants with
  tokens, and client kits that join a meeting from a token.

## The realtime binding

```yaml
resources:
  rtc:
    kind: realtime
    binding: REALTIME     # optional: the name in env (isolates)
```

The binding uses a TURN key and an SFU app that belong to the environment; opngw creates them on
first use, so components hold no secret:

```ts
import { realtime } from "@opngw/sdk"

const rtc = realtime("rtc")              // isolates: env.REALTIME
const { iceServers } = await rtc.generateIceServers({ ttl: 3600 })

const meeting = await rtc.createMeeting({ title: "Standup" })
const { token } = await rtc.addParticipant(meeting.id, {
  name: "Ada",
  presetName: "group_call_host",          // or group_call_participant, webinar_viewer, your own
  customParticipantId: "user-1",
})
// hand `token` to the client
```

Every SDK has the same calls (`GenerateIceServers`, `CreateMeeting`, `AddParticipant`, … in Go,
`generate_ice_servers`, `create_meeting`, `add_participant`, … in Python and Rust,
`generateIceServers`, `createMeeting`, `addParticipant`, … in Java, `…Async` in .NET), plus the
SFU calls `newSession`, `newTracks`, `renegotiate`, `closeTracks`, `updateTracks`,
`newDataChannels` and `getSession`. The dev runtimes answer them with `501 unsupported_in_dev`.

## Join from a browser

```html
<script type="module">
  import "@opngw/realtime-kit/ui"
</script>
<opngw-meeting token="…" base-uri="https://api.example.com"></opngw-meeting>
```

`<opngw-meeting>` shows a tile per participant, microphone, camera, screen and leave buttons and
the chat. For your own interface use the core:

```ts
import { RealtimeKit } from "@opngw/realtime-kit"

const meeting = await RealtimeKit.init({ authToken: token, baseURI: "https://api.example.com" })
meeting.addEventListener("trackAdded", (e) => show(e.detail.participant, e.detail.track))
await meeting.join()
await meeting.self.enableAudio()
await meeting.self.enableVideo()
meeting.chat.sendTextMessage("Hello")
```

## Join from React Native or Expo

```ts
import { useMeeting, ParticipantView } from "@opngw/realtime-kit-react-native"

const { meeting, participants, joined } = useMeeting({ authToken: token, baseURI })
```

It needs `react-native-webrtc` in the app (a development build with Expo).

## Presets

Presets decide what a participant may do: `can_produce_audio`, `can_produce_video`,
`can_produce_screenshare`, `can_send_chat`, `can_kick`, `can_record`, `can_end_meeting`.
Manage them with `GET|POST /api/v1/tenants/<tenant>/realtime/kit/<app>/presets`. An app starts
with `group_call_host`, `group_call_participant` and `webinar_viewer`.

## The SFU API directly

Create an app in the console (**Realtime → Apps**) or with
`POST /api/v1/tenants/<tenant>/realtime/apps {"name"}`; the answer's `secret` is shown once.
Then use Cloudflare's calls with the base URL `https://<api host>/realtime/v1`:

```sh
curl -X POST https://<api host>/realtime/v1/apps/$APP_ID/sessions/new \
  -H "Authorization: Bearer $APP_SECRET"
```

`sessions/{id}/tracks/new` (local tracks with an offer, remote tracks by `sessionId` and
`trackName`, `simulcast.preferredRid`), `renegotiate`, `tracks/close`, `tracks/update` and
`GET sessions/{id}` work as at Cloudflare.

Recording writes a session's pushed tracks into one of your buckets, one object per track
(`<prefix><session>/<trackName>-<start>.<ext>`: Ogg/Opus for audio, IVF for VP8/VP9/AV1, an
Annex B stream for H.264):

```sh
curl -X POST https://<api host>/realtime/v1/apps/$APP_ID/sessions/$SESSION_ID/recordings \
  -H "Authorization: Bearer $APP_SECRET" \
  -d '{"bucket": "media", "prefix": "recordings/"}'
# stop it: DELETE …/sessions/$SESSION_ID/recordings/<recording id>
```

`tracks` limits it to some track names; `prefix` defaults to `recordings/`. In a meeting, a
participant whose preset allows recording sends `{"type": "record", "bucket": "…"}` on the join
WebSocket to record every session of the meeting.

## Data channels through the SFU

A session publishes a data channel, other sessions of the same app subscribe to it, and the media
node sends every message to all subscribers, as with Cloudflare Realtime. The peer connection
needs an SCTP transport, so offer a channel of your own before `sessions/new`:

```js
const pc = new RTCPeerConnection()
pc.createDataChannel("bootstrap")            // gives the offer its m=application section
// … sessions/new with the offer, setRemoteDescription(answer) …

// Publisher
const { dataChannels: [pub] } = await sfu("POST", `/sessions/${mySession}/datachannels/new`, {
  dataChannels: [{ location: "local", dataChannelName: "chat" }],
})
const chat = pc.createDataChannel("chat", { negotiated: true, id: pub.id })
chat.onopen = () => chat.send("hello")

// Subscriber (another session)
const { dataChannels: [sub] } = await sfu("POST", `/sessions/${theirSession}/datachannels/new`, {
  dataChannels: [{ location: "remote", sessionId: mySession, dataChannelName: "chat" }],
})
pc.createDataChannel("chat", { negotiated: true, id: sub.id }).onmessage = (e) => console.log(e.data)
```

- Subscribers receive with the publisher's delivery: `ordered` (default `true`),
  `maxPacketLifeTime` or `maxRetransmits`, given in the publisher's entry.
- Messages up to 64 KiB are forwarded; larger ones, and messages a subscriber cannot take because
  its buffer is full, are dropped for that subscriber (the media keeps flowing).
- When the publisher closes the channel or its session ends, the subscribers' channels close.
- From a worker: `env.realtime(name).newDataChannels(sessionId, body)` (`new_data_channels`,
  `NewDataChannels(Async)` in the other SDKs).

## Usage and sessions

**Realtime → Sessions** lists open sessions with their tracks; **Realtime → Usage** shows
sessions, bytes and track seconds per app and day next to the TURN usage.
