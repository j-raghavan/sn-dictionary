# ADR-0012: Pin a lookup slice onto the note page as a captured image (issue #57)

- Status: proposed
- Date: 2026-12-30
- Relates to / refines: ADR-0001 (the plugin owns rendering + the OCR-to-lookup pipeline), ADR-0004 (the Definition/Thesaurus popup this adds a footer action to)
- Spec: `spec/SPEC-PIN-TO-PAGE.md`

## Context and Problem Statement

Issue #57 (reporter `zorael`): a lookup over several stacked dictionaries (needed for word + character coverage, including CJK) runs many maximised screens. Today the only way to carry the result into the note is **Copy**, which puts the **whole** entry on the OS clipboard as text; there is no way to keep just one sense beside the handwriting, and while the popup is open the pen cannot write on the page. The plugin is, by design, pure-read over the page (README "How it works"): it never modifies, inserts, or deletes page content. #57 asks it to put something on the page for the first time.

Two hard constraints shape every option:

1. **The overlay and the page cannot share the pen.** A plugin cannot keep a writable popup floating over a writable page; closing the plugin is what hands the pen back (README step 6; `src/sdk/closeView.ts`).
2. **No host API rasterizes a plugin's own view.** The whole `NativePluginAPI` surface rasterizes *page* content only (`generateCurrentDocImage`, `generateNotePng`, `generateLassoPreview`); none photographs a React view. So the plugin cannot screenshot itself through the SDK.

## Decision

Add a **Pin to page** button to the popup footer (next to Copy and Close). It captures the **currently-visible slice** of the result as a PNG, places it on the active note page as an ordinary erasable image at a plugin-chosen rect (~55% page width), pre-selects it, and closes the plugin so the page is writable.

Four decisions make it work:

- **Capture by a plugin-owned native module, not the SDK.** A new Kotlin view in the existing `com.sndict.ui` package (beside `PenToolObserver`) draws the capture-region view to a software `Canvas`-backed `Bitmap` (`View.draw(Canvas)`) → a PNG in the plugin files dir. This is feasible because SnDict already ships its own native packages in `app.npk`; the capture is the same mechanism as `PenToolObserver`, not a runtime add. `View.draw(Canvas)` needs no `Window`/`Surface` (the plugin overlay may have neither), works on all API levels, and because the inner `ScrollView` clips its overflow, a subtree draw captures only the visible region - which is exactly what makes "scroll-to-frame" the selection model, and lets the wrapper exclude sibling chrome. A **self-capturing wrapper view** (holding its own ref) is used rather than cross-window `nativeID` resolution, since the overlay view is not under the host Activity's decor. **Device-confirmed 2026-12-30** (throwaway spike, Manta/Chauvet): the overlay view captured crisply (not black), the `ScrollView` clipped the off-screen senses, and the only wrinkle was the host's file-write whitelist - `/sdcard` root is blocked, so the PNG goes to the plugin's `filesDir` (where `insertElements` reads `picturePath`), with `MyStyle/SnDict` as the pullable path for spikes. `PixelCopy` was the initial candidate but rejected: it needs an `android.view.Window` the overlay may lack, and an on-screen-rect copy cannot exclude sibling chrome. The lifted-out tabs/search row leaves a blank reserved band inside the captured subtree; the native view finds it by `nativeID` and omits those rows from the PNG, so nothing on screen has to change for the capture. The PNG's background is 0xFE white, not 0xFF: the note app lets the page template show through every other shade tried, and only 0xFE hides it, so the text stays readable on lined, dotted and grid pages without detecting the template. A thin hand-drawn frame (`PinFrame`) marks where the image ends.

- **Place via `createElement(TYPE_PICTURE=200) + insertElements`, at a plugin-chosen rect.** Device-verified (Manta / Chauvet / sn-plugin-lib 0.2.5): building a `TYPE_PICTURE` element with `picture = {picturePath, rect{left,top,right,bottom}}` in page pixels, then `saveCurrentNote → insertElements(notePath, page, [el]) → reloadFile`, lands the PNG pixel-exact at the chosen rect, **additive** (existing page content never read-modified), with no manual placement step. Then `lassoElements(rect + halo)` pre-selects it and `closePluginView` hands back the pen.

- **Scroll-to-frame, not text selection.** The on-device result has no partial-selection affordance (the #57 cause). The slice is whatever is on screen when the button is tapped: the headword/reading live in a fixed header above the scrolling body, so they are always captured; the body shows whatever was scrolled into view. The user "picks" by scrolling. No selection UI is built.

- **The upgrade to sn-plugin-lib 0.2.5 ships in the same PR, first.** The repo pins `^0.2.3`; the spike ran on 0.2.5, and points→pixels is host-gated on the reported SDK version, so the bundled lib and the host SDK must line up before any page-pixel rect math. The bump is the first commit; the feature stacks on top.

The design follows the established **ports-and-adapters** seam: a new optional `pinToPage` method on `PopupActions` (`src/ui/popupController.ts`), the engine (`index.js`) wires the real SDK calls, host tests inject a fake. The only genuinely new logic that needs tests - the empty-rect placement - is a **pure** function (`computePinRect`) host-tested to 100% branch; the SDK calls sit in `src/sdk/pinPort.ts`, host-tested against the SDK's real response envelopes; only the native capture bridge is device-only and coverage-excluded, like `src/native/clipboard.ts`.

## Considered Options

- **Host-rendered TEXT elements (`createElement(TYPE_TEXT=500)`) instead of an image.** Captures no pixels, so it sidesteps the native module - but CJK / multi-dictionary / formatting fidelity via host TEXT is device-unverified, and the reporter's results are CJK-heavy. Rejected as primary; kept as a fallback only if capture proves infeasible on device.
- **`PluginNoteAPI.insertImage(pngPath)` for placement.** Simpler call, but it forces a page-center drop into the firmware's interactive AreaSelectionView (manual drag/resize every time). `createElement(TYPE_PICTURE)+insertElements` places at a chosen rect with no manual step. `insertImage` stays a documented fallback if the element path misbehaves.
- **Overload the Copy button to copy only the visible part.** Rejected: one button acting two ways depending on scroll position is surprising, and Copy's whole-entry-as-text output is the right behaviour for pasting elsewhere. Copy stays unchanged; Pin is separate.
- **Build a text-selection / highlight UI to pick part of the result.** Rejected: the on-device text has no selection affordance (the #57 cause) and selection on e-ink is costly; scroll-to-frame is cheaper and sufficient.
- **Screenshot via the SDK / a bundled view-shot npm module.** Not possible: no SDK rasterizes a plugin view, and a plugin cannot add arbitrary native modules at runtime. The plugin-owned `app.npk` module is the only route.
- **Hard-code the pin rect (as the spike did).** Rejected: the spike's hard-coded rect overlapped the user's writing. `computePinRect` prefers the space below the existing content, clamped inside the page. The probe sees one box around everything on the page, so when there is no room below or beside it the image lands over existing content. It is then left unselected, because the lasso would select the content under it too.

## Consequences

- The plugin is no longer strictly pure-read: it adds exactly one element per pin via `insertElements` (additive; INV1 in the spec). It never reads-and-rewrites existing content, so the pure-read-of-existing invariant is preserved in spirit.
- A new native module means a new device-only surface (DEVICE-UNVERIFIED, coverage-excluded) and a mandatory on-device verification pass before ship - drawing the overlay view to a bitmap cannot be host-tested.
- The pinned content is a picture: no reflow, no search, no text selection after it lands.
- One new permission? No - `FILE:WRITE` is already declared. No network, no new data leaving the device (the PNG stays in the plugin files dir).
- The 0.2.5 bump is a prerequisite carried in the same PR; if 0.2.5 introduces an ABI/API break, it is recorded here (F1-FR2) and resolved before the feature code.
