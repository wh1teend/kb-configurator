# BastardKB Raw HID protocol

The canonical machine-readable wire declarations are in [the protocol spec](../../packages/protocol/spec/).

This describes the local QMK and community-module sources used for BastardKB Charybdis and Dilemma builds, not a generic VIA/Argos specification. References beginning `quantum/` or `tmk_core/` are relative to `bastardkb-qmk`; `argos/` and `bk_pointing_device/` are relative to `qmk_userspace/modules/bastardkb`; `ec11/` refers to the corresponding 3x5 or 3x6 keymap under `qmk_userspace/keyboards/bastardkb/charybdis`.

## Framing and matching

- Raw HID usage page `FF60`, usage `61`, WebHID report ID `0`, 32 data bytes (no report-ID byte in the payload). The chooser accepts keyboards with that Raw HID collection; only USB VID `A8F8` and the product IDs below select built-in profiles. Sources: `argos/config.h:6–7`, `tmk_core/protocol/usb_descriptor.h:308`, `tmk_core/protocol/usb_descriptor.c:645–675`.
- Layouts below start at byte 0; hex literals are shown without `0x`. Unspecified request bytes are zero. The firmware edits the request buffer and sends all 32 bytes, leaving every unspecified reply byte unchanged. `echo` means the full unchanged packet, not proof that a change was accepted or that a split write succeeded. `BE`/`LE` denote a two-byte word unless otherwise indicated.
- Header length is the number of consecutive unchanged bytes to compare starting at byte 0. For `FF` (unhandled), compare the same bytes except byte 0 and return `unsupported`. If the header does not match (or a report has the wrong length), dispatch it as unsolicited. In particular a combo setter sends five `[90 00 …]` packets before its actual `[90 0E index …]` reply. This version has no implemented keyboard capture sender; its declarations/comments are not evidence of an active capture protocol.
- There is no sequence ID: serialize requests and never retry, even on timeout. A timeout or ambiguous send failure makes the connection desynced. Drop every subsequent input packet in that state, reject queued/new requests, and require close/open with a new transport to resume. Never wait for replies from known no-reply commands.
- Firmware dispatch: `quantum/via.c:290–305,479–490` calls `via_command_kb` first. The Argos override intercepts leading `90`; recognized commands return `true` even if their `send_data` is `false`, so VIA does not send a second reply. Unknown Argos **command IDs** fall through and generate VIA `FF` preserving byte 1 on. Unknown Argos **term subcommands** are consumed silently; unknown supported-pointer subcommands instead echo. See `argos/argos.c:116–131,401–432,523–559` and `bk_pointing_device/bk_pointing_device.c:90–163`.

| BastardKB model | PID | Matrix | QMK LEDs | Argos stride | Stock physical encoders |
|---|---|---|---:|---:|---:|
| Charybdis Nano | `1832` | 8×5 | 36 | 36 | 0 |
| Charybdis | `1833` | 10×6 | 58 | 56 | 0 |
| Charybdis Mini | `1834` | 8×6 | 42 | 41 | 0 |
| Dilemma 3x5+2 | `1835` | 8×5 | 0 | no lighting | 0 |
| Dilemma 3x5+3, Cirque / Procyon / trackball | `1836` | 8×5 | 72 | 72 | 2 |
| Dilemma Max, Cirque / Procyon | `1837` | 10×6 | 104 | 102 / 104 | 2 |

Matrix dimensions and QMK LED counts come from `keyboards/bastardkb`'s `keyboard.json`/`info.json`; the Argos stride comes from `RGBLIGHT_LED_COUNT` in the userspace `vendor` or `ec11` keymap. The Dilemma 3x5+2 reserves RGB storage but has neither RGB driver enabled. The Dilemma Max builds share a PID: Argos device type `01` identifies the Procyon stride and `03` the Cirque stride. Without either type, per-LED reads and writes stay disabled until a compatible pointer choice confirms the stride. The simulator uses compiled stock or vendor keymaps and exposes the selected encoders in left-to-right order. Selecting only a left encoder and right trackball on a Mini/Nano uses the original EC11 keymap. Regenerate the stock and vendor fixtures using `scripts/gen-vendor-defaults.mjs`.

## VIA (protocol 000D)

Command IDs: `quantum/via.h:42,54–77,88–114`. VIA replies to all commands below, including unsupported commands with `FF`.

| Operation | Request bytes | Reply bytes | Header | Effect / firmware source |
|---|---|---|---:|---|
| Get protocol version | `01` | `01 version:BE` | 1 | `quantum/via.c:301–305` |
| Get switch matrix state | `02 03 rowOffset` | `02 03 rowOffset rowBits[]` | 3 | Read-only snapshot starting at `rowOffset` (`quantum/via.h:56,82`, `quantum/via.c:324–350`); paging and secure behavior below |
| Get layer count | `11` | `11 layers` | 1 | `quantum/via.c:451–454`; `quantum/dynamic_keymap.c:35–37`; Argos overrides to 8 (`argos/post_config.h:28–32`) |
| Get keycode | `04 layer row col` | `04 layer row col keycode:BE` | 4 | Invalid coordinate returns `KC_NO`; `quantum/via.c:398–403`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:81–92` |
| Set keycode | `05 layer row col keycode:BE` | echo | 4 | Updates 2 EEPROM bytes; invalid coordinates ignored; `quantum/via.c:404–407`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:94–100` |
| Reset keymap | `06` | echo | 1 | Restores compiled key and encoder maps; does not clear macros; `quantum/via.c:408–411`, `quantum/dynamic_keymap.c:57–75` |
| Read keymap bytes | `12 offset:BE length` | same header, then `length` bytes | 4 | Up to 28 bytes/report; outside keymap reads zero; `quantum/via.c:455–460`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:125–138` |
| Write keymap bytes | `13 offset:BE length data[length]` | echo | 4 | Up to 28 bytes/report; outside keymap ignores writes; EEPROM update for each in-range byte; `quantum/via.c:461–466`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:140–151` |
| Get encoder | `14 layer index clockwise` | `14 layer index clockwise keycode:BE` | 4 | `clockwise=1`, counterclockwise `0`; `FF` if map not compiled; out-of-range with map compiled returns `KC_NO`; `quantum/via.c:467–478`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:102–114` |
| Set encoder | `15 layer index clockwise keycode:BE` | echo | 4 | Persistent; invalid addresses ignored (or `FF` if absent); `quantum/via.c:467–478`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:116–123` |
| Get macro count | `0C` | `0C count` | 1 | Default 16 (`quantum/dynamic_keymap.h:25–27`); `quantum/via.c:425–428` |
| Get macro byte capacity | `0D` | `0D size:BE` | 1 | `quantum/via.c:429–434`; Argos sets 8192 (`argos/post_config.h:90–95`) |
| Read macro bytes | `0E offset:BE length` | same header, then `length` bytes | 4 | Up to 28/report; beyond capacity reads zero; `quantum/via.c:435–440`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:157–169` |
| Write macro bytes | `0F offset:BE length data[length]` | echo | 4 | Up to 28/report; beyond capacity ignored; persistent; `quantum/via.c:441–446`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:171–181` |
| Reset macros | `10` | echo | 1 | Zeroes macro EEPROM; `quantum/via.c:447–450`, `quantum/nvm/eeprom/nvm_dynamic_keymap.c:183–194` |
| Get RGB value | `08 03 valueId` | `08 03 valueId value` | 3 | See value IDs below; `quantum/via.c:254–259,665–714` |
| Set RGB value | `07 03 valueId value` | echo | 3 | Runtime only, then core RGB split sync if compiled; `quantum/via.c:716–743`, `quantum/split_common/transactions.c:575–597` |
| Save RGB | `09 03` | echo | 2 | Flushes RGB matrix configuration to EEPROM; `quantum/via.c:679–682,745–747` |
| Reset VIA EEPROM | `0A` | echo or `FF` | 1 | Only compiled with `VIA_EEPROM_ALLOW_RESET` (not defined by these keymaps). Invalidates and rewrites VIA magic/options, keymap/encoders and macros; EEPROM `nvm_via_erase` is a no-op, not an Argos/factory erase. `quantum/via.c:120–133,418–424`, `quantum/nvm/eeprom/nvm_via.c:11–13` |

The switch matrix uses `ceil(cols / 8)` bytes per row, most significant byte first; column 0 is bit 0 of the last byte in each row. Each reply carries up to `floor(28 / ceil(cols / 8))` rows starting at `rowOffset`. Bytes after the last returned row are unchanged; the board definition supplies the dimensions. Both EC11 targets fit in one reply. Firmware reports zero bits unless `VIA_INSECURE` was compiled in or QMK Secure is currently unlocked. There is no lock-state indicator in this reply: a locked matrix and an unlocked matrix with every key released look identical.

Keymap offset is `layer*rows*cols*2 + row*cols*2 + col*2`; bulk bytes are row-major, including vacant matrix positions, with BE keycodes. Counts are not encoded in the buffer. Encoder storage immediately follows all keys; layer stride `NUM_ENCODERS*4`, index stride `4`, CW byte offset `0`, CCW `2`. Macro storage follows encoders (or keys if no encoder map). The keymap buffer commands never reach either adjacent region (`quantum/nvm/eeprom/nvm_dynamic_keymap.c:34–69,81–151`).

The configurator probes encoder indices 0 through 3 on layer 0, stopping at the first `FF` reply. `FF` at index 0 means the encoder map is unsupported. The composed simulator returns `FF` outside its physical slots so the count is known. In stock QMK, an out-of-range index returns `KC_NO`, which can also be a valid mapped value. Four echoed replies leave the count unknown; choose the physical encoder sides in Hardware. The original EC11 firmware has two stored slots but only slot 0 is physical. Defaults for slot 0 (CCW/CW): Mini `D9/DA, AA/A9, 032B/012B, DB/DC`; Nano `D9/DA, 01/01, 032B/012B, AA/A9, DB/DC, 01/01, 01/01`. Slot 1 is `KC_NO` for explicitly compiled layers; extra Argos layers use `KC_TRNS` in both slots (`ec11/config.h:55–65`, 3x6 `ec11/keymap.c:97–108`, 3x5 `ec11/keymap.c:219–236`, `quantum/keymap_introspection.c:67–72`).

Macro data consists of NUL-terminated QMK Send String streams. If the last byte is nonzero, QMK refuses to execute macros (write-in-progress guard, `quantum/dynamic_keymap.c:140–171`). Full buffer writes mark it busy before updating and clear it only after all chunks succeed; interrupted writes can leave macros disabled until explicitly rewritten or reset. Raw byte operations leave encoding to the caller.

RGB IDs: `01` brightness byte (normalized to 0–255, set via `scale8` against `RGB_MATRIX_MAXIMUM_BRIGHTNESS`), `02` effect byte (`0` off; otherwise enable and select the firmware effect, clamped above its last effect), `03` speed byte, `04` hue byte followed by saturation byte. Brightness and color setters do nothing while disabled. Effect IDs are build-dependent; RGB value IDs outside the list may echo unchanged rather than report unsupported (`quantum/via.c:690–742`, `quantum/rgb_matrix/rgb_matrix.c:580–600,632–644`).

Both EC11 builds compile effects 1–44 (0 off). The defaults are effect 13 (`CYCLE_LEFT_RIGHT`), brightness 64, and speed 32. Sources: `keyboards/bastardkb/charybdis/info.json:8–51`, `quantum/rgb_matrix/rgb_matrix.h:52–79,117–145`, `quantum/rgb_matrix/post_config.h`, and `quantum/rgb_matrix/animations/rgb_matrix_effects.inc`.

## Argos (protocol 0007)

IDs and record definitions: `argos/argos.h:11–108`. `bool` encodes as `00`/`01` (firmware treats other nonzero inputs as true). Unqualified numeric fields in the table are single bytes.

| Operation | Request bytes | Reply bytes | Header | Effect / source (`argos/argos.c`) |
|---|---|---|---:|---|
| Keyboard info | `90 01` | `90 01 version:BE tapDanceCount comboCount comboKeyCount theme keycodesMajor keycodesMinor keycodesPatch welcomeShown tappingTerm:BE comboTerm:BE pointerLeft` | 2 | 50 tap dances, 24 combos, 4 keys, keycodes 0.0.8, pointer side 1=left/0=right; lines 132–154 |
| Get combo | `90 02 index` | `90 02 index enabled result:LE reserved[2] keys:LE[]` | 3 | Runtime combo; reserved unmodified. Invalid index is **silent**; lines 244–260 |
| Set combo | `90 0E index result:BE keys:BE[]` | echo, after one `[90 00 …]` per result/input key | 3 | Separate EEPROM updates with duplicate filtering and zero-slot compaction; then reloads runtime entry; lines 164–177, `argos/argos_combo.c:138–213` |
| Set theme | `90 06 theme` | echo | 2 | Stores preference; read via keyboard info; lines 195–201 |
| Get tap dance | `90 07 index` | `90 07 index tap:LE hold:LE doubleTap:LE tapHold:LE term:LE` | 3 | Reads EEPROM; invalid index returns zero fields; lines 203–221 |
| Set tap dance | `90 08 index tap:BE hold:BE doubleTap:BE tapHold:BE term:LE` | echo | 3 | Each action and term write saves/reloads the entry separately and sets internal enabled flag; invalid index is ignored but still echoed; lines 229–242; `argos/argos_tapdance.c:223–277` |
| Set welcome shown | `90 10 shown` | echo | 2 | EEPROM config write; lines 156–162 |
| Set global tapping term | `90 11 term:BE` | echo | 2 | Stores term, but current tapping callback falls back to compile-time `TAPPING_TERM`; lines 179–185; `argos/argos_tapdance.c:31–46` |
| Set global combo term | `90 12 term:BE` | echo | 2 | EEPROM config write, runtime reads term; lines 187–193,519–521 |
| Set tap dance action at key | `90 13 layer row col keycode:BE action` | `90 13 index assignedKeycode:BE tap:BE hold:BE doubleTap:BE tapHold:BE` | 2 | **Replies despite stale no-reply comment.** Reuses/allocates dance, writes keymap when necessary. If all slots are full firmware falls back to overwriting entry **0**; the client checks for a free slot before requesting an allocation. Deleting an action can demote the key to the tap keycode and clear the dance's tap field. Actions 0–3 in same order as `08`. Lines 272–357 |
| Get per-LED RGB | `90 14 layer index offset` | `90 14 r g b passthrough on custom` | 2 | Address overwritten by reply; lines 364–380 |
| Set per-LED RGB | `90 15 layer 00 00 r g b passthrough on custom offset index` | echo | 13 | Match through the final address byte; the two zeros are legacy row/col. Saves record on master and sends RPC to secondary to update its own EEPROM, ignores split result; lines 382–399, `argos/argos_rgb.c:150–182` |
| Get flow / quick tap term | `90 1A 01` / `90 1A 03` | same header, then `term:BE` | 3 | Lines 523–559 |
| Set flow / quick tap term | `90 1A 02 term:BE` / `90 1A 04 term:BE` | echo | 3 | EEPROM config write; lines 523–559 |

The Argos EEPROM base is `DYNAMIC_KEYMAP_EEPROM_MAX_ADDR`, with the optional LED matrix region (0/8 bytes), optional pointer configuration (142 bytes), 11-byte global config, 24×12-byte combo records, 50×11-byte tap dances, then 10 layers of 4-byte RGB records. Global config contains internal first-run flag, theme, shown flag and the four `uint16_t` timing fields. Combo EEPROM contains four keys, result, runtime state and disabled/active/valid bits (the loader doesn't restore the disabled flag); `00 00` terminates inputs. Tap dance EEPROM contains four keycodes, a raw custom term and an internal enabled flag. A comment describes a flag in term bit 15, but this implementation reads/writes/uses the entire nonzero `uint16_t` value without masking it. RGB EEPROM stores three color bytes and packed passthrough/on/custom bits; HID represents these as separate bytes. Pointer EEPROM holds flags, 14×7-byte mode configs (inversion, DPI step data, min DPI, layer), five direction-key records, active mode and timeout. The on-wire layouts above and below are not dumps of those structs. Sources: `argos/argos.c:59–113`, `argos/post_config.h:34–95`, `argos/argos.h:65–108`, `argos/argos_combo.c:44–55`, `bk_pointing_device/bk_pointing_device.h:41–72`.

LED lookup is `layer * RGBLIGHT_LED_COUNT + index + offset`, with **no** firmware bounds check (`argos/argos_rgb.c:150–188`). EC11 Argos uses stride 41 Mini / 36 Nano (`ec11/config.h:39–42`), but QMK's Mini matrix has 42 logical slots (3x6 `info.json:9`, `3x6.c:37–52`). The synthetic Mini LED 41 aliases the next layer's LED 0, so the app refuses that address. The ring also has no independent HID indexes: its driver mirrors logical LED 19 at matrix `[3,4]` (3x6 `ec11/ec11_led_ring.c:4–12,24–42`).

`custom=false` lets the base effect render, `custom=true/on=false` forces black, `custom=true/on=true/passthrough=true` leaves the base effect untouched, otherwise the stored color is rendered with firmware brightness scaling (`argos/argos_rgb.c:94–124`).

Legacy captures/deletion (`90 03`, `90 04`, `90 0F`) are consumed with **no** reply or action in this firmware; no client calls them. Enumerated but unimplemented IDs (`05`, `09`, `0A`, `0B`, `0D`, `16`–`19`) fall through to VIA `FF`. No unsupported term subcommands are sent. VIA `0B` (bootloader jump) is declared but absent from dispatch; no client action. Other VIA commands and channels not listed in this document aren't used.

## BastardKB pointing device (Argos `90 0C`)

Optional `BK_HAS_POINTING_DEVICE` routes `90 0C` to the pointing module; without it, VIA responds `FF 0C subcommand …`. The dispatcher otherwise always echoes or fills a reply, even for unsupported subcommands/inapplicable writes; there is no separate status (`argos/argos.c:401–419`, `bk_pointing_device/bk_pointing_device.h:26–38`, `bk_pointing_device/bk_pointing_device.c:90–163`). Every setter updates the pointer EEPROM config, but no pointer setter sends a dedicated split RPC; active DPI additionally calls QMK's targeting/pointer driver. This is distinct from Argos per-LED split persistence.

| Operation | Request bytes | Reply bytes | Header |
|---|---|---|---:|
| Get mode | `90 0C 01 mode` | `90 0C 01 mode dpi:LE min:LE step max:LE invertX invertY left:LE right:LE up:LE down:LE activateOnLayer` | 4 |
| Set DPI | `90 0C 02 mode dpi:LE` | echo | 4 |
| Set inversion | `90 0C 03 mode axis enabled` (0=X, 1=Y) | echo | 5 |
| Get device info | `90 0C 04` | `90 0C 04 type legacyZero[14] autoMouse autoPrecision` | 3 |
| Set auto mouse layer | `90 0C 05 enabled` | echo | 3 |
| Set auto precision | `90 0C 06 enabled` | echo | 3 |
| Set custom keys | `90 0C 07 mode left:LE right:LE up:LE down:LE` | echo | 4 |
| Set activate-on-layer | `90 0C 08 mode layer` | echo | 4 |
| Get auto mouse timeout | `90 0C 09` | `90 0C 09 timeout:BE` | 3 |
| Set auto mouse timeout | `90 0C 0A timeout:BE` | echo | 3 |

Mode IDs `0`–`13`: normal, sniping, dragscroll, cursor, brightness, zoom, volume, tab switch, history, custom 1–5. Only custom IDs `9`–`13` fill the directional words or accept custom keys. Do not query other modes: the mode getter indexes `activate_on_layer` without a validity check. DPI step is one byte; other DPI values are LE. Set stores a truncated unsigned step `(dpi - min) / step`, without validating the range; active applied DPI is clamped only later. Use the bounds and step from `getModeInfo`. Device `type`: `0` unknown (no other fields populated), `1` Procyon, `2` trackball, `3` Cirque. Auto mouse writes also apply to the current runtime; EEPROM timeout may read zero before the first set even when QMK currently uses its compile-time timeout. Sources: `bk_pointing_device/bk_pointing_modes.h:27–45`, `bk_pointing_device/bk_pointing_modes.c:88–113,305–339,356–394,414–434`, `bk_pointing_device/bk_pointing_device.c:122–155,165–242,374–395`.

## Text Slots (protocols 1 and 2)

The optional `wh1teend/text_slots` module uses VIA custom channel `00` via `via_custom_value_command_kb()` (`quantum/via.c:218–281,412–417`), independent of Argos. `FF` from INFO means the session exposes no Text Slots client. The following legacy v1 fields are all bytes:

| Operation | Request bytes | Reply bytes | Header |
|---|---|---|---:|
| Get capabilities | `08 00 70` | `08 00 70 version slotCount maxLen` (`01 20 7E`) | 3 |
| Read slot | `08 00 71 slot offset` | `08 00 71 slot offset totalLen chunk[26]` | 5 |
| Write slot | `07 00 72 slot offset totalLen chunk[26]` | echo | 5 |

Slots are indexed `0`–`31`, with up to 126 UTF-8 bytes each. READ accepts offsets through the stored length, writes the length in every reply, and zero-pads unused payload bytes. WRITE starts/restarts staging with offset 0; nonzero offsets must refer to the staged slot and length and advance by 26 bytes. The slot continues to expose its old value until the final chunk completes, at which point firmware writes the record once. `offset=0,totalLen=0` clears the slot. Unsupported commands, bad bounds, and out-of-order writes echo with byte 0 replaced by `FF`. The client assembles raw bytes before decoding UTF-8, so a character may span reports. Storage is a 4096-byte QMK user datablock: `54 53 01 20` header followed by 32 records of `[length, utf8[126]]`.

Assign `TS_0`–`TS_31` (`7E40`–`7E5F`) to send slot text on key-down; holding or releasing a key does not send text. Empty slots emit nothing. Each input report is `A7 54 eventId slot totalLen offset chunk[26]`; offsets increase in 26-byte increments, and an 8-bit event ID advances once per nonempty activation. These reports are unsolicited, not replies. A host should reassemble chunks by event ID and discard incomplete events after 500 ms. HID clients that treat the next input report as a reply can be confused if a slot key is pressed while awaiting a command.

Expanded v2 (`qmk_userspace/modules/wh1teend/text_slots/text_slots.c:222–271,274–294`):

| Operation | Request bytes | Reply bytes | Header |
|---|---|---|---:|
| Get capabilities | `08 00 70` | `08 00 70 02 slotCount maxLen:LE heapFree:LE heapSize:LE` | 3 |
| Read slot | `08 00 71 slot offset:LE` | `08 00 71 slot offset:LE totalLen:LE chunk[24]` | 6 |
| Write slot | `07 00 72 slot offset:LE totalLen:LE chunk[24]` | echo; see error below | 6 |

INFO encodes 256 slots as a zero count byte and reports a 1024-byte per-slot ceiling. `heapFree` excludes committed text but includes uncommitted staging space. Offset zero starts a new write; the firmware needs the full new length free before it can replace the old entry. It allocates or compacts a shared EEPROM heap, stages contiguous 24-byte chunks there, and commits the table entry on the final chunk. A zero-length offset-zero write clears the slot. An out-of-space initial write returns `FF 00 72 FE offset:LE …`; only that command permits the substituted slot byte in a matched unsupported reply. Other invalid requests preserve the header except byte 0. Compaction is not a power-loss journal.

The v2 reserved range is `TS_0`–`TS_255` (`7E40`–`7F3F`). Event packets are `A7 55 eventId slot totalLen:LE offset:LE chunk[24]` (up to 43 packets); the configurator also still accepts legacy `A7 54` reports. Empty slots send no packets. Expanded Argos demos use v2; stock/legacy test fixtures preserve v1. `pressTextSlot(slot)` simulates an activation; `pressKey` recognizes base-layer text slots.

## Layer metadata (protocols 1–4)

The optional `wh1teend/layer_meta` module shares VIA custom channel `00` with Text Slots. All fields below are bytes; unhandled commands or invalid fields echo with the leading byte replaced by `FF`.

| Operation | Request bytes | Reply bytes | Header |
|---|---|---|---:|
| Subscribe to layer events (v4) | `07 00 73 enabled` | echo | 4 |
| Get metadata info | `08 00 74` | `08 00 74 version maxLayers visibleCount nameMax` | 3 |
| Get a layer name | `08 00 75 layer` | `08 00 75 layer len utf8[nameMax]` | 4 |
| Set a layer name | `07 00 75 layer len utf8[nameMax]` | echo | 4 |
| Set visible layer count | `07 00 76 count` | echo | 4 |
| Get host layer (v2+) | `08 00 77` | `08 00 77 layer` | 3 |
| Set host layer (v2+) | `07 00 77 layer` | echo | 4 |

Versions 1 and 2 limit UTF-8 names to 16 bytes; v3 and v4 advertise `nameMax=24` and support 32 layers. Name limits come from INFO. Names persist in the QMK keyboard datablock and can be accessed for hidden layers; an empty name clears the override. `visibleCount` ranges from 1 to `maxLayers`. HOST_LAYER is RAM-only with `FF` meaning none. Name and visibility writes do not alter keys or encoder mappings. VIA `11` reports all physical layers, including hidden layers. The expanded local builds have 32 Argos RGB layers, 255 tap dances, 128 macros and a 16 KiB macro buffer; older builds retain their firmware-reported counts and the legacy 10-layer Argos RGB store (`qmk_userspace/modules/wh1teend/layer_meta/layer_meta.c:117–196`).

The configurator exposes `session.layerMeta` only after the INFO probe succeeds. The simulator defaults `layerMeta` to the value of its `argos` option; metadata is retained across simulated reconnects.

EVENTS is RAM-only (`enabled` 0 or 1), disabled at boot and on suspend. Transitioning from disabled to enabled queues an initial snapshot; repeated enable is idempotent. The firmware coalesces changes to at most one unsolicited `A7 4C seq layerState:LE32 defaultLayerState:LE32 highestLayer` per 20 ms. `seq` wraps from `FF` to `00`; bytes 12–31 are zero. Highest layer is calculated from the union of both masks (0 if neither has any bits). These packets are never request replies (`layer_meta/layer_meta.c:82–114,129–147`; `hid_events.c:19–39` under `qmk_userspace/modules/wh1teend/`).

## Tap-hold (protocol 1)

The optional `wh1teend/tap_hold` module uses VIA custom channel `00`. The session exposes `tapHold` after the INFO probe succeeds. Unsupported commands or invalid fields return `FF` with the remaining address bytes unchanged.

| Operation | Request bytes | Reply bytes | Header |
|---|---|---|---:|
| Info | `08 00 78` | `08 00 78 01 rows cols supported` | 3 |
| Get global | `08 00 79` | `08 00 79 01 flags tapping:LE16 quick:LE16 flow:LE16` | 3 |
| Set global | `07 00 79 01 flags tapping:LE16 quick:LE16 flow:LE16` | echo | 3 |
| Get key | `08 00 7A row col` | `08 00 7A row col overrides term:LE16` | 5 |
| Set key | `07 00 7A row col overrides term:LE16` | echo | 5 |
| Reset key overrides | `07 00 7B` | echo | 3 |

Global `flags` use bits 0 chordal hold, 1 permissive hold, 2 hold on other key press, and 3 Flow Tap. INFO `supported` adds bit 4 tapping-term and bit 5 quick-tap-term support (`3F` in v1). KEY uses two bits each for permissive (shift 0), hold-on-other (shift 2), and chordal (shift 4): 0 inherit, 1 on, 2 off, 3 invalid. Tapping terms of 0 inherit; configured quick/flow terms of 0 disable the respective behavior. Before the first global write, the firmware returns inherited Argos or built-in quick/flow values. Argos tap dances retain their own timing. Global SET persists the 8-byte versioned record; KEY SET persists one 3-byte record at `row * cols + col` within the key matrix array. RESET clears that array only (`qmk_userspace/modules/wh1teend/tap_hold/tap_hold.c:21–56,65–77,102–145,171–232`).

## Host OS profiles (protocol 1)

The optional `wh1teend/os_profile` module uses VIA custom channel `00`. The session exposes `osProfile` after the INFO probe succeeds.

| Operation | Request bytes | Reply bytes | Header |
|---|---|---|---:|
| Info | `08 00 7C` | `08 00 7C 01 detectedOS applied osKeys` | 3 |
| Get profile | `08 00 7D os` | `08 00 7D os enabled swapCtrlGui defaultLayer` | 4 |
| Set profile | `07 00 7D os enabled swapCtrlGui defaultLayer` | echo | 4 |
| Reapply detected OS profile | `07 00 7E` | echo | 3 |

OS values are 0 unsure, 1 Linux, 2 Windows, 3 macOS and 4 iOS. `enabled`, `swapCtrlGui` and `applied` are each 0 or 1. `defaultLayer` is a physical layer index or `FF` to keep the underlying default. SET persists the named profile; it does not activate it. Detection or REAPPLY applies the detected profile at runtime (both Ctrl/GUI pairs and optional default layer), so INFO can still show the previous applied status after editing (`qmk_userspace/modules/wh1teend/os_profile/os_profile.c:41–65,67–106,141–177`).

`osKeys` is 1 when the firmware handles the OS shortcut keycodes `7F40`–`7F43` (`OS_ZOOM_OUT`, `OS_ZOOM_IN`, `OS_UNDO`, `OS_REDO`, right after the 256 text slot keycodes) and 0 from older firmware. On press they send ⌘ to a detected macOS or iOS host and Ctrl otherwise; redo is ⇧⌘Z, Ctrl+Y on Windows and Ctrl+Shift+Z elsewhere. They bypass the profile's Ctrl/GUI swap, and the release always matches the press.

Backup v8 saves tap-hold settings/overrides and all five OS profiles when supported. It does not activate a restored OS profile or persist event subscriptions. Tap-hold v1 does not report whether returned globals were explicit or inherited, so backups preserve the values, not that distinction.

## RP2040 firmware updates

The supported VIA application answers `08 00 80` with `08 00 80 42 4B 42 01`. `07 00 80 01` echoes its request before rebooting into the signed updater. VIA `0B` is not used. Unsigned main-branch EC11 builds answer the same value with `52 4F 4D 01` ("ROM") and reboot into the RP2040 ROM bootloader instead; a site with WebHID access can therefore disconnect the keyboard until it is replugged, and the configurator only sends the request from `/firmware`.

The `a8f8:b001` updater uses unnumbered 64-byte HID reports on usage page `ff60`, usage `61`. Each reply echoes the command and tag and includes one status byte. The configurator checks the `.bkfw` manifest, board ID, half, version floor, image size and SHA-256 before upload. The updater authenticates the signature and verifies flash before acknowledging `FINISH`; the configurator then sends `REBOOT` and reconnects the keyboard. The first updater connection may require its own browser device-picker permission.

**BOOT recovery:** Hold BOOT while plugging in the disconnected half, then select the `2e8a:0003` USB boot ROM. Double-tapping RESET is only an option on older firmware. The ROM cannot identify the keyboard model or authenticate a UF2; choose an image matching the exact hardware and intended flash layout, and flash each half separately. Do not use application-only `.bkfw` files for BOOT recovery.

The bundled UF2s are legacy (unsigned) EC11 recovery images; this branch's `qmk:build` produces signed bkboot apps instead. Replace them only with `FIRMWARE_DIR=<verified legacy UF2 dir> node scripts/sync-firmware.mjs`, which copies them into `apps/configurator/public/uf2` and records lengths and SHA-256 hashes. The application validates the hash for bundled images and the block signatures, RP2040 family, complete numbering, and aligned XIP addresses for all images. Before erasing a partially covered 4 KiB sector, the configurator reads its current contents and overlays only pages supplied by the UF2. All pages in each erased sector are restored and verified. A power loss after an erase can still lose neighbouring data, and verification does not establish hardware compatibility.

PICOBOOT uses the claimed vendor interface only. `pico-sdk/src/common/boot_picoboot_headers/include/boot/picoboot.h` defines 32-byte LE command packets (magic `431FD10B`, command token, ID, argument size, transfer length, arguments) and vendor/interface control requests `41` (reset) and `42` (last command status). Per `picotool/picoboot_connection/picoboot_connection.c`, command/data go over bulk OUT, readback over bulk IN, and the acknowledgement goes in the opposite direction (a zero-length IN response or a one-byte OUT transfer for a read acknowledgement). The configurator runs `01` exclusive access, `06` exit XIP, `03` erase, `05` page write, `84` read and compare, then `02` reboot; it does not reboot after interrupted or incomplete writes. Re-enter BOOTSEL and start again after unplugging or cancelling.
