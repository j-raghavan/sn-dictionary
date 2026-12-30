package com.sndict.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.common.MapBuilder
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewGroupManager
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.RCTEventEmitter
import com.facebook.react.views.view.ReactViewGroup
import java.io.File
import java.io.FileOutputStream

// DEVICE-VERIFIED-PENDING (#57). A self-capturing wrapper view: when JS bumps
// the `captureNonce` prop to a new nonzero value, it draws ITSELF (and all its
// descendants) to a software Bitmap via View.draw(Canvas), writes a PNG to the
// plugin's filesDir, and emits an `onCaptured` direct event back to JS.
//
// Why View.draw(Canvas) and not PixelCopy: the plugin overlay may have no
// android.view.Window (PixelCopy.request(Window, ...) needs one), while
// draw(Canvas) needs none and renders RN text crisply onto a software canvas.
// Because the inner ScrollView clips its overflow, a subtree draw captures
// exactly the on-screen slice, and sibling chrome (lifted out in JS) is simply
// not a descendant, so it is never drawn. A self-capturing view (holding its
// own ref) is used rather than cross-window nativeID resolution because the
// overlay is not under the host Activity's decor. This mirrors the existing
// PenToolObserver native seam and cannot run under jest (MotionEvent / Bitmap /
// Canvas are unbound off-device); its JS consumer is host-tested.
class SnDictPinCaptureView(context: ThemedReactContext) : ReactViewGroup(context) {

  private val themedContext: ThemedReactContext = context

  // The last nonce acted on. 0 (the @ReactProp default) and repeats are
  // ignored, so a capture fires once per distinct nonzero bump.
  private var lastNonce: Int = 0

  fun setCaptureNonce(nonce: Int) {
    if (nonce == 0 || nonce == lastNonce) {
      return
    }
    lastNonce = nonce
    // Draw on the UI thread, after the current layout pass has settled.
    post { captureToPng(nonce) }
  }

  private fun emit(payload: WritableMap) {
    themedContext
      .getJSModule(RCTEventEmitter::class.java)
      .receiveEvent(id, "captured", payload)
  }

  private fun fail(nonce: Int, error: String) {
    val payload: WritableMap = Arguments.createMap()
    payload.putBoolean("success", false)
    payload.putInt("nonce", nonce)
    payload.putString("error", error)
    emit(payload)
  }

  private fun captureToPng(nonce: Int) {
    val w = width
    val h = height
    // A zero-size view has nothing to capture (e.g. not laid out yet).
    if (w <= 0 || h <= 0) {
      fail(nonce, "capture view has zero size (w=$w h=$h)")
      return
    }
    try {
      val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      // Fill white first: the overlay may be transparent, and a note picture
      // element wants an opaque white background on e-ink, not black.
      canvas.drawColor(Color.WHITE)
      draw(canvas)
      // The host sandbox blocks /sdcard; filesDir is whitelisted and is where
      // insertElements reads picturePath.
      val file = File(themedContext.filesDir, "sndict-pin-$nonce.png")
      FileOutputStream(file).use { out ->
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
      }
      bitmap.recycle()
      val payload: WritableMap = Arguments.createMap()
      payload.putBoolean("success", true)
      payload.putInt("nonce", nonce)
      payload.putString("path", file.absolutePath)
      payload.putInt("width", w)
      payload.putInt("height", h)
      emit(payload)
    } catch (e: Throwable) {
      // Never throw across the bridge; report a typed failure instead.
      fail(nonce, e.message ?: e.toString())
    }
  }
}

// DEVICE-VERIFIED-PENDING (#57). Exposes SnDictPinCaptureView to JS as
// "SnDictPinCapture" with the `captureNonce` prop and the `onCaptured` direct
// event (registrationName "onCaptured").
class SnDictPinCaptureViewManager : ViewGroupManager<SnDictPinCaptureView>() {

  override fun getName(): String = "SnDictPinCapture"

  override fun createViewInstance(
    reactContext: ThemedReactContext,
  ): SnDictPinCaptureView = SnDictPinCaptureView(reactContext)

  @ReactProp(name = "captureNonce", defaultInt = 0)
  fun setCaptureNonce(view: SnDictPinCaptureView, nonce: Int) {
    view.setCaptureNonce(nonce)
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
    MapBuilder.of(
      "captured",
      MapBuilder.of("registrationName", "onCaptured"),
    )
}
