package com.sndict.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The hand-drawn box around a pinned image (#57). */
class PinFrameTest {
  private val width = 1200.0
  private val height = 500.0
  private val scale = 1.875
  private val sides = PinFrame.sides(width, height, scale)
  private val points = sides.flatten()

  @Test
  fun `the box has four sides, each running past its corners`() {
    assertEquals(4, sides.size)
    val inset = PinFrame.INSET * scale
    assertTrue(sides[0].first().x < inset)
    assertTrue(sides[0].last().x > width - inset)
    assertTrue(sides[1].first().y < inset)
    assertTrue(sides[1].last().y > height - inset)
  }

  @Test
  fun `the whole stroke stays on the image and clear of the content`() {
    val half = PinFrame.STROKE * scale / 2
    val padding = PinFrame.PADDING * scale
    points.forEach {
      assertTrue(it.x - half >= 0 && it.x + half <= width)
      assertTrue(it.y - half >= 0 && it.y + half <= height)
      val insideContent =
        it.x + half > padding && it.x - half < width - padding &&
          it.y + half > padding && it.y - half < height - padding
      assertTrue(!insideContent)
    }
  }

  @Test
  fun `the sides wobble, the same way every time`() {
    assertTrue(sides[0].map { it.y }.distinct().size > 10)
    assertEquals(sides, PinFrame.sides(width, height, scale))
  }
}
