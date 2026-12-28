package expo.modules.tenisshore

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import java.nio.FloatBuffer
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal class BrandEncoder(context: Context) : AutoCloseable {
  private val environment = OrtEnvironment.getEnvironment()
  private val session = OrtSession.SessionOptions().use { options ->
    options.setIntraOpNumThreads(1)
    options.setInterOpNumThreads(1)
    val model = context.assets.open("tenisshore-mobilenetv2.onnx").use { it.readBytes() }
    environment.createSession(model, options)
  }

  fun encode(source: Bitmap, bottom: Double?): List<Double> {
    val edge = 224
    val height = (source.height * (bottom ?: 1.0)).roundToInt().coerceIn(1, source.height)
    val aspect = 180.0 / 125
    val cropWidth = minOf(source.width, (height * aspect).roundToInt()).coerceAtLeast(1)
    val cropHeight = minOf(height, (cropWidth / aspect).roundToInt()).coerceAtLeast(1)
    val left = (source.width - cropWidth) / 2
    val top = (height - cropHeight) / 2
    val sample = Bitmap.createBitmap(edge, edge, Bitmap.Config.ARGB_8888)
    val pixels = IntArray(edge * edge)
    try {
      val scaledHeight = (edge / aspect).toFloat()
      val pad = (edge - scaledHeight) / 2
      val canvas = Canvas(sample)
      canvas.drawColor(Color.rgb(124, 116, 104))
      canvas.drawBitmap(source, Rect(left, top, left + cropWidth, top + cropHeight),
        RectF(0f, pad, edge.toFloat(), pad + scaledHeight), Paint(Paint.FILTER_BITMAP_FLAG))
      sample.getPixels(pixels, 0, edge, 0, 0, edge, edge)
    } finally {
      sample.recycle()
    }
    val features = FloatArray(pixels.size * 3)
    for ((i, pixel) in pixels.withIndex()) {
      features[i] = (Color.red(pixel) / 255f - .485f) / .229f
      features[i + pixels.size] = (Color.green(pixel) / 255f - .456f) / .224f
      features[i + 2 * pixels.size] = (Color.blue(pixel) / 255f - .406f) / .225f
    }
    return OnnxTensor.createTensor(environment, FloatBuffer.wrap(features), longArrayOf(1, 3, 224, 224)).use { input ->
      session.run(mapOf("data" to input)).use { output ->
        val values = (output[0] as OnnxTensor).floatBuffer
        val vector = FloatArray(values.remaining()).also { values.get(it) }
        val norm = sqrt(vector.sumOf { it.toDouble() * it })
        require(norm.isFinite() && norm > 0) { "El modelo no obtuvo características de esta foto." }
        vector.map { it / norm }
      }
    }
  }

  override fun close() = session.close()
}
