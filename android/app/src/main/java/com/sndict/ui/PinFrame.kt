package com.sndict.ui

import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.sin

// #57. The hand-drawn box around a pinned image, which sets it apart from the
// handwriting and page lines around it. Same look as sn-canvas's note thumbnail
// frame, kept quieter: one pass, no tag. Each side is its own slightly wobbly
// line running a little past the corners, the way a box is sketched by hand.
// Pure geometry with a fixed wobble, so every pin is framed alike.
object PinFrame {
  data class Point(val x: Double, val y: Double)

  // Everything below is in units of `scale` (display density).
  /** Room the frame needs on each side of the content. */
  const val PADDING = 16.0

  /** How far the frame sits in from the image's edge. */
  const val INSET = 7.0
  const val STROKE = 1.5

  private const val OVERSHOOT = 4.0
  private const val WOBBLE = 1.0

  // Two sines whose wavelengths never line up, so the wobble does not repeat.
  private const val STEP = 8.0
  private const val WAVELENGTH = 30.0
  private const val SECOND_WAVELENGTH = 11.5
  private const val MIX = 0.65

  /** The four sides of a [width] x [height] image's frame, clockwise from the top. */
  fun sides(width: Double, height: Double, scale: Double): List<List<Point>> {
    val near = INSET * scale
    val right = width - near
    val bottom = height - near
    val over = OVERSHOOT * scale
    return listOf(
      Point(near - over, near) to Point(right + over, near),
      Point(right, near - over) to Point(right, bottom + over),
      Point(right + over, bottom) to Point(near - over, bottom),
      Point(near, bottom + over) to Point(near, near - over),
    ).mapIndexed { side, (from, to) -> wobbly(from, to, phase = side * 1.7, scale = scale) }
  }

  private fun wobbly(from: Point, to: Point, phase: Double, scale: Double): List<Point> {
    val length = hypot(to.x - from.x, to.y - from.y)
    if (length == 0.0) {
      return listOf(from)
    }
    val normalX = -(to.y - from.y) / length
    val normalY = (to.x - from.x) / length
    val steps = ceil(length / (STEP * scale)).toInt()
    return (0..steps).map { step ->
      val t = step.toDouble() / steps
      val along = length * t / scale
      val offset = WOBBLE * scale *
        (MIX * sin(along / WAVELENGTH + phase) +
          (1 - MIX) * sin(along / SECOND_WAVELENGTH + phase * 2))
      Point(
        from.x + (to.x - from.x) * t + normalX * offset,
        from.y + (to.y - from.y) * t + normalY * offset,
      )
    }
  }
}
