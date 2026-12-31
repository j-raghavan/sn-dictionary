// Device-only. Bridge to the native pin-capture view
// (SnDictPinCaptureView.kt). It is a self-capturing wrapper: a
// ReactViewGroup that, on a change to a nonzero `captureNonce`, draws
// itself (and all its descendants) to a software Bitmap via
// View.draw(Canvas), writes a PNG to the plugin files dir, and emits a
// direct `onCaptured` event with {success, nonce, path, width, height}.
//
// This is the #57 capture primitive: View.draw(Canvas) needs no Window
// (the plugin overlay may lack one) and, because the inner ScrollView
// clips its overflow, a subtree draw captures exactly the on-screen
// slice. The capture region is scoped by which nodes are DESCENDANTS of
// this view (the popup restructures so header + body are inside and the
// chrome is lifted out), since a subtree draw cannot skip descendants.
//
// Coverage-excluded (jest.config.js) like clipboard.ts / penToolObserver.ts:
// requireNativeComponent isn't bound off the device. getPinCaptureView()
// returns null off-device (jest, or the native view missing); the popup
// falls back to a plain View wrapper in that case so it still renders.

import type React from 'react';
import type {ViewProps} from 'react-native';

// The native `onCaptured` payload. Success carries the written PNG path
// and its pixel size; failure carries a reason. `nonce` echoes the
// captureNonce that triggered the draw so a stale event can be ignored.
export type PinCapturedEvent = {
  nativeEvent:
    | {success: true; nonce: number; path: string; width: number; height: number}
    | {success: false; nonce: number; error: string};
};

export type PinCaptureProps = ViewProps & {
  // Bumped to a nonzero value to request a capture; the native view
  // tracks the last value and draws only on a change to a new nonzero.
  captureNonce: number;
  onCaptured?: (event: PinCapturedEvent) => void;
};

// Resolved once: null when the native component can't be required (jest,
// off-device). Callers treat null as
// "no capture available" and fall back to a plain View wrapper.
let cached: React.ComponentType<PinCaptureProps> | null | undefined;

export const getPinCaptureView =
  (): React.ComponentType<PinCaptureProps> | null => {
    if (cached === undefined) {
      try {
        const {requireNativeComponent} = require('react-native');
        cached = requireNativeComponent(
          'SnDictPinCapture',
        ) as React.ComponentType<PinCaptureProps>;
      } catch {
        cached = null;
      }
    }
    return cached ?? null;
  };
