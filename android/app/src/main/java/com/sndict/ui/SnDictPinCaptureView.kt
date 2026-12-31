package com.sndict.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.widget.ScrollView
import androidx.core.view.children
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.common.MapBuilder
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewGroupManager
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.RCTEventEmitter
import com.facebook.react.uimanager.util.ReactFindViewUtil
import com.facebook.react.views.view.ReactViewGroup
import java.io.File
import java.io.FileOutputStream

// #57. A self-capturing wrapper view: when JS bumps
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

  // Draws this view's rows [top, bottom) at `destTop` on the canvas.
  private fun drawSlice(canvas: Canvas, top: Int, bottom: Int, destTop: Int) {
    if (bottom <= top) {
      return
    }
    canvas.save()
    canvas.translate(0f, (destTop - top).toFloat())
    canvas.clipRect(0, top, width, bottom)
    draw(canvas)
    canvas.restore()
  }

  private val framePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
    color = Color.DKGRAY
  }

  private fun drawFrame(canvas: Canvas) {
    val scale = resources.displayMetrics.density
    framePaint.strokeWidth = (PinFrame.STROKE * scale).toFloat()
    PinFrame.sides(canvas.width.toDouble(), canvas.height.toDouble(), scale.toDouble())
      .forEach { side ->
        val path = Path()
        path.moveTo(side.first().x.toFloat(), side.first().y.toFloat())
        side.drop(1).forEach { path.lineTo(it.x.toFloat(), it.y.toFloat()) }
        canvas.drawPath(path, framePaint)
      }
  }

  // Where the visible body text ends. A maximized popup stretches the body to
  // fill the card, and the blank space under a short entry would be pinned as a
  // large white block. Keeps the same gap below the text as above it.
  private fun contentEnd(bandBottom: Int, h: Int): Int {
    val scroll = children.firstOrNull { it is ScrollView } as? ScrollView ?: return h
    val content = scroll.getChildAt(0) ?: return h
    val gap = (scroll.top - bandBottom).coerceAtLeast(0)
    return (scroll.top + content.height - scroll.scrollY + gap).coerceIn(bandBottom, h)
  }

  private fun captureToPng(nonce: Int) {
    val w = width
    val h = height
    // A zero-size view has nothing to capture (e.g. not laid out yet).
    if (w <= 0 || h <= 0) {
      fail(nonce, "capture view has zero size (w=$w h=$h)")
      return
    }
    // The band JS reserves under its floating tabs/search row is blank in this
    // subtree, so leave it out: draw what is above it, then what is below it
    // moved up. No band is a plain full-height draw.
    val band = ReactFindViewUtil.findView(this, SKIP_BAND_ID)
    val bandTop = (band?.top ?: 0).coerceIn(0, h)
    val bandBottom = (band?.bottom ?: 0).coerceIn(bandTop, h)
    val end = contentEnd(bandBottom, h)
    val outH = end - (bandBottom - bandTop)
    if (outH <= 0) {
      fail(nonce, "nothing to capture outside the reserved band (h=$h)")
      return
    }
    try {
      val pad = (PinFrame.PADDING * resources.displayMetrics.density).toInt()
      val bitmap =
        Bitmap.createBitmap(w + 2 * pad, outH + 2 * pad, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      // The overlay may be transparent, so fill the background first.
      canvas.drawColor(PAPER_WHITE)
      drawFrame(canvas)
      canvas.translate(pad.toFloat(), pad.toFloat())
      drawSlice(canvas, 0, bandTop, 0)
      drawSlice(canvas, bandBottom, end, bandTop)
      // The host sandbox blocks /sdcard; filesDir is whitelisted and is where
      // insertElements reads picturePath.
      // Timestamped: the nonce restarts with the JS bundle, and reusing a name
      // would overwrite an earlier pin's file.
      val file =
        File(themedContext.filesDir, "sndict-pin-${System.currentTimeMillis()}.png")
      // compress reports a failed write by returning false, not by throwing.
      val written = FileOutputStream(file).use { out ->
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
      }
      val (imageWidth, imageHeight) = bitmap.width to bitmap.height
      bitmap.recycle()
      if (!written) {
        file.delete()
        fail(nonce, "could not write the PNG")
        return
      }
      val payload: WritableMap = Arguments.createMap()
      payload.putBoolean("success", true)
      payload.putInt("nonce", nonce)
      payload.putString("path", file.absolutePath)
      payload.putInt("width", imageWidth)
      payload.putInt("height", imageHeight)
      emit(payload)
    } catch (e: Throwable) {
      // Never throw across the bridge; report a typed failure instead.
      fail(nonce, e.message ?: e.toString())
    }
  }

  private companion object {
    // nativeID of the reserved band, a direct child (DefinitionPopup.tsx).
    const val SKIP_BAND_ID = "sndict-pin-skip"

    // The note app's own pen white (0xFE), the one shade it draws over the page
    // template. Measured on a Manta: a grid shows through 255 and through every
    // grey tried from 253 to 224, and is fully hidden by 254.
    val PAPER_WHITE = Color.rgb(0xFE, 0xFE, 0xFE)
  }
}

// #57. Exposes SnDictPinCaptureView to JS as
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
