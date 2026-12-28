package expo.modules.tenisshore

import android.content.Intent
import android.content.pm.PackageInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

class UpdateFileProvider : FileProvider()

class TenisshoreModule : Module() {
  private val visionExecutor = Executors.newSingleThreadExecutor()
  private var brandEncoder: BrandEncoder? = null
  private val context get() = requireNotNull(appContext.reactContext)
  private fun localFile(uri: String): File {
    val file = File(URI(uri)).canonicalFile
    val allowed = listOf(context.filesDir, context.cacheDir).map { it.canonicalPath }
    require(allowed.any { file.path == it || file.path.startsWith(it + File.separator) }) { "El archivo debe estar en el almacenamiento privado de la app." }
    return file
  }
  private fun updateFile(uri: String): File {
    val file = localFile(uri)
    require(file.parentFile == File(context.cacheDir, "updates").canonicalFile && file.isFile) {
      "La APK debe estar en la carpeta privada de actualizaciones."
    }
    return file
  }

  @Suppress("DEPRECATION")
  private fun packageVersion(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

  private fun diagnosticMetadata(report: String): JSONObject {
    val pkg = context.packageManager.getPackageInfo(context.packageName, 0)
    val device = JSONObject().put("manufacturer", Build.MANUFACTURER)
      .put("model", Build.MODEL).put("android", Build.VERSION.RELEASE)
      .put("sdk", Build.VERSION.SDK_INT).put("abi", Build.SUPPORTED_ABIS.toList().joinToString(","))
      .put("process64Bit", android.os.Process.is64Bit())
    val app = JSONObject().put("package", context.packageName)
      .put("versionName", pkg.versionName).put("versionCode", packageVersion(pkg))
    return JSONObject(report).put("device", device).put("app", app)
  }

  private fun output(extension: String): File = File(context.cacheDir, "tenisshore-${UUID.randomUUID()}.$extension")
  private fun bitmap(uri: String, edge: Int = 3000): Bitmap {
    val file = localFile(uri)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    require(bounds.outWidth > 0 && bounds.outHeight > 0) { "No se pudo leer la imagen." }
    val options = BitmapFactory.Options().apply { inSampleSize = imageSampleSize(bounds.outWidth, bounds.outHeight, edge) }
    val source = requireNotNull(BitmapFactory.decodeFile(file.path, options))
    val factor = min(1f, edge.toFloat() / max(source.width, source.height))
    if (factor == 1f) return source
    return Bitmap.createScaledBitmap(source, (source.width * factor).toInt(), (source.height * factor).toInt(), true).also { source.recycle() }
  }
  private fun writeJpeg(bitmap: Bitmap): File {
    val file = output("jpg")
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
    return file
  }

  private fun samplePhoto(uri: String, width: Int, height: Int, edge: Int): Map<String, Any> {
    val source = bitmap(uri, edge)
    try {
      val sample = Bitmap.createScaledBitmap(source, width, height, true)
      try {
        val pixels = IntArray(width * height)
        sample.getPixels(pixels, 0, width, 0, 0, width, height)
        return mapOf("width" to width, "height" to height, "pixels" to pixels.toList())
      } finally { if (sample !== source) sample.recycle() }
    } finally { source.recycle() }
  }

  private fun prepareTextRegion(uri: String, bounds: List<Double>, invert: Boolean): Bitmap {
    require(bounds.size == 4 && bounds.all { it.isFinite() && it in 0.0..1.0 })
    val original = bitmap(uri, 2000)
    return try {
      val x = (original.width * bounds[0]).toInt()
      val y = (original.height * bounds[1]).toInt()
      val width = (original.width * bounds[2]).toInt() - x
      val height = (original.height * bounds[3]).toInt() - y
      require(width > 0 && height > 0)
      val pixels = IntArray(width * height)
      original.getPixels(pixels, 0, width, x, y, width, height)
      for (i in pixels.indices) {
        val rgb = pixels[i]
        val luma = (77 * Color.red(rgb) + 150 * Color.green(rgb) + 29 * Color.blue(rgb)) / 256
        val tone = (if (invert) (225 - luma) * 3 else (luma - 55) * 2).coerceIn(0, 255)
        pixels[i] = Color.rgb(tone, tone, tone)
      }
      Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    } finally { original.recycle() }
  }

  private fun recognizeBitmap(source: Bitmap, promise: Promise) {
    val start = SystemClock.elapsedRealtime()
    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    recognizer.process(InputImage.fromBitmap(source, 0))
      .addOnSuccessListener { result ->
        val tokens = result.textBlocks.flatMap { block -> block.lines.flatMap { line -> line.elements.mapNotNull { element ->
          element.boundingBox?.let { box -> mapOf("text" to element.text, "x" to box.left, "y" to box.top, "width" to box.width(), "height" to box.height()) }
        } } }
        promise.resolve(mapOf("width" to source.width, "height" to source.height, "tokens" to tokens, "elapsedMs" to SystemClock.elapsedRealtime() - start))
      }
      .addOnFailureListener { error -> promise.reject("OCR_FAILED", error.message, error) }
      .addOnCompleteListener { source.recycle(); recognizer.close() }
  }

  override fun definition() = ModuleDefinition {
    Name("TenisshoreNative")

    OnDestroy {
      visionExecutor.execute { brandEncoder?.close() }
      visionExecutor.shutdown()
    }

    AsyncFunction("brandEmbedding") { uri: String, bottom: Double?, promise: Promise ->
      visionExecutor.execute {
        try {
          android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND)
          val encoder = brandEncoder ?: BrandEncoder(context).also { brandEncoder = it }
          val photo = bitmap(uri, 512)
          try {
            promise.resolve(encoder.encode(photo, bottom))
          } finally {
            photo.recycle()
          }
        } catch (error: Exception) {
          promise.reject("BRAND_VISION_FAILED", error.message, error)
        } catch (error: LinkageError) {
          promise.reject("BRAND_VISION_UNAVAILABLE", error.message, error)
        }
      }
    }

    AsyncFunction("verifyUpdateApk") { uri: String, expected: String ->
      val hash = MessageDigest.getInstance("SHA-256")
      updateFile(uri).inputStream().use { input ->
        val buffer = ByteArray(64 * 1024)
        var count = input.read(buffer)
        while (count != -1) {
          hash.update(buffer, 0, count)
          count = input.read(buffer)
        }
      }
      hash.digest().joinToString("") { "%02x".format(it) }.equals(expected, ignoreCase = true)
    }

    AsyncFunction("openUpdatePermission") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      Unit
    }

    AsyncFunction("installUpdateApk") { uri: String ->
      val file = updateFile(uri)
      val packageManager = context.packageManager
      val archive = packageManager.getPackageArchiveInfo(file.path, 0)
      val installed = packageManager.getPackageInfo(context.packageName, 0)
      require(archive != null && archive.packageName == context.packageName && packageVersion(archive) > packageVersion(installed)) {
        "El archivo no es una versión nueva de Tenisshore para este teléfono."
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
        false
      } else {
        val content = FileProvider.getUriForFile(context, "${context.packageName}.tenisshore.updates", file)
        context.startActivity(Intent(Intent.ACTION_VIEW)
          .setDataAndType(content, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
        true
      }
    }

    AsyncFunction("photoSignature") { uri: String ->
      val source = bitmap(uri, 160)
      try {
        val small = Bitmap.createScaledBitmap(source, 16, 16, true)
        try {
          val pixels = IntArray(256)
          small.getPixels(pixels, 0, 16, 0, 0, 16, 16)
          mapOf("aspect" to source.width.toDouble() / source.height, "pixels" to
            pixels.flatMap { listOf(Color.red(it), Color.green(it), Color.blue(it)) })
        } finally { if (small !== source) small.recycle() }
      } finally { source.recycle() }
    }

    AsyncFunction("sampleCardPhoto") { uri: String -> samplePhoto(uri, 64, 160, 320) }
    AsyncFunction("sampleProductSheet") { uri: String -> samplePhoto(uri, 240, 320, 600) }

    AsyncFunction("validateImage") { uri: String ->
      val file = localFile(uri)
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.path, bounds)
      require(bounds.outWidth in 1..12000 && bounds.outHeight in 1..12000 && bounds.outWidth.toLong() * bounds.outHeight <= 40_000_000) { "La copia contiene una foto inválida o demasiado grande." }
      val source = bitmap(uri, 1024)
      source.recycle()
    }

    AsyncFunction("recognize") { uri: String, promise: Promise ->
      recognizeBitmap(bitmap(uri), promise)
    }

    AsyncFunction("recognizePriceFooter") { uri: String, bounds: List<Double>, promise: Promise ->
      recognizeBitmap(prepareTextRegion(uri, bounds, true), promise)
    }

    AsyncFunction("recognizeCompactLabel") { uri: String, bounds: List<Double>, promise: Promise ->
      recognizeBitmap(prepareTextRegion(uri, bounds, false), promise)
    }

    // Coordinates are normalized, clockwise: top-left, top-right, bottom-right, bottom-left.
    AsyncFunction("rectify") { uri: String, corners: List<Double> ->
      require(corners.size == 8 && corners.all { it.isFinite() && it in 0.0..1.0 }) { "Selecciona cuatro esquinas válidas." }
      val source = bitmap(uri)
      try {
        val src = corners.mapIndexed { i, v -> (v * if (i % 2 == 0) source.width else source.height).toFloat() }.toFloatArray()
        val width = max(hypot(src[2] - src[0], src[3] - src[1]), hypot(src[4] - src[6], src[5] - src[7])).toInt().coerceIn(32, 3000)
        val height = max(hypot(src[6] - src[0], src[7] - src[1]), hypot(src[4] - src[2], src[5] - src[3])).toInt().coerceIn(32, 3000)
        val dst = floatArrayOf(0f, 0f, width.toFloat(), 0f, width.toFloat(), height.toFloat(), 0f, height.toFloat())
        val matrix = Matrix()
        require(matrix.setPolyToPoly(src, 0, dst, 0, 4)) { "Las esquinas no forman un área válida." }
        val target = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        try {
          val canvas = Canvas(target)
          canvas.drawColor(Color.WHITE)
          canvas.drawBitmap(source, matrix, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
          mapOf("uri" to writeJpeg(target).toURI().toString(), "width" to width, "height" to height)
        } finally { target.recycle() }
      } finally { source.recycle() }
    }

    AsyncFunction("renderCard") { uri: String, brand: String, code: String, price: String, sizes: String ->
      val source = bitmap(uri, 1080)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 34f; color = Color.rgb(24, 41, 43) }
      val sizeLines = mutableListOf<String>()
      var line = "Tallas:"
      for (word in sizes.split(" ")) {
        if (paint.measureText("$line $word") > 980) { sizeLines.add(line); line = word } else line += " $word"
      }
      sizeLines.add(line)
      val photoHeight = min(900, (source.height * (1080f / source.width)).toInt())
      val target = Bitmap.createBitmap(1080, photoHeight + 250 + sizeLines.size * 46, Bitmap.Config.ARGB_8888)
      try {
        val canvas = Canvas(target)
        canvas.drawColor(Color.WHITE)
        val ratio = min(1080f / source.width, photoHeight.toFloat() / source.height)
        val w = source.width * ratio; val h = source.height * ratio
        canvas.drawBitmap(source, null, RectF((1080 - w) / 2, (photoHeight - h) / 2, (1080 + w) / 2, (photoHeight + h) / 2), paint)
        paint.textSize = 42f
        canvas.drawText(brand.take(40), 50f, photoHeight + 64f, paint)
        paint.textSize = 34f
        canvas.drawText("Código: ${code.take(60)}", 50f, photoHeight + 120f, paint)
        canvas.drawText("Precio: $price USD", 50f, photoHeight + 172f, paint)
        sizeLines.forEachIndexed { index, text -> canvas.drawText(text, 50f, photoHeight + 228f + index * 46, paint) }
        writeJpeg(target).toURI().toString()
      } finally { source.recycle(); target.recycle() }
    }

    AsyncFunction("createAppDiagnostic") { report: String, imageUris: List<String> ->
      val metadata = diagnosticMetadata(report)
      val zip = File(context.cacheDir, "tenisshore-reporte-${UUID.randomUUID()}.zip")
      try {
        ZipOutputStream(zip.outputStream().buffered()).use { out ->
          val missing = JSONArray()
          for ((index, uri) in imageUris.withIndex()) {
            val name = "fotos/${index + 1}.jpg"
            val image = runCatching { localFile(uri).takeIf { it.isFile } }.getOrNull()
            if (image == null) {
              missing.put(name)
              continue
            }
            out.putNextEntry(ZipEntry(name))
            image.inputStream().use { it.copyTo(out) }
            out.closeEntry()
          }
          metadata.put("missingImages", missing)
          out.putNextEntry(ZipEntry("diagnostico.json"))
          out.write(metadata.toString().toByteArray(Charsets.UTF_8))
          out.closeEntry()
        }
        zip.toURI().toString()
      } catch (error: Throwable) { zip.delete(); throw error }
    }

    AsyncFunction("createBackup") { manifest: String, rootUri: String, paths: List<String> ->
      val root = localFile(rootUri)
      val zip = output("zip")
      try {
        ZipOutputStream(zip.outputStream().buffered()).use { out ->
          out.putNextEntry(ZipEntry("manifest.json")); out.write(manifest.toByteArray(Charsets.UTF_8)); out.closeEntry()
          for (path in paths.distinct()) {
            require(Regex("photos/[a-zA-Z0-9_-]+\\.(jpg|jpeg|png)").matches(path)) { "Ruta de foto inválida." }
            val file = File(root, path).canonicalFile
            require(file.path.startsWith(root.canonicalPath + File.separator) && file.isFile) { "Falta una foto del catálogo: $path" }
            out.putNextEntry(ZipEntry(path)); file.inputStream().use { it.copyTo(out) }; out.closeEntry()
          }
        }
        zip.toURI().toString()
      } catch (error: Throwable) { zip.delete(); throw error }
    }

    AsyncFunction("extractBackup") { zipUri: String ->
      val zip = localFile(zipUri)
      val folder = File(context.cacheDir, "restore-${UUID.randomUUID()}").apply { mkdirs() }
      try {
        val names = mutableSetOf<String>()
        var total = 0L
        ZipInputStream(zip.inputStream().buffered()).use { input ->
          var entry = input.nextEntry
          val buffer = ByteArray(8192)
          while (entry != null) {
            val name = entry.name
            require(names.add(name) && names.size <= 5000) { "La copia contiene entradas duplicadas o demasiados archivos." }
            require(name == "manifest.json" || Regex("photos/[a-zA-Z0-9_-]+\\.(jpg|jpeg|png)").matches(name)) { "La copia contiene una ruta no permitida." }
            val file = File(folder, name).canonicalFile
            require(file.path.startsWith(folder.canonicalPath + File.separator))
            file.parentFile?.mkdirs()
            var entryBytes = 0L
            file.outputStream().use { out ->
              var count = input.read(buffer)
              while (count != -1) {
                total += count; entryBytes += count
                require(total <= 1024L * 1024 * 1024 && entryBytes <= 20L * 1024 * 1024) { "La copia supera el tamaño permitido." }
                out.write(buffer, 0, count); count = input.read(buffer)
              }
            }
            input.closeEntry(); entry = input.nextEntry
          }
        }
        val manifest = File(folder, "manifest.json")
        require(manifest.isFile && manifest.length() <= 8L * 1024 * 1024) { "La copia no tiene un manifiesto válido." }
        mapOf("folderUri" to folder.toURI().toString(), "manifestJson" to manifest.readText(Charsets.UTF_8))
      } catch (error: Throwable) { folder.deleteRecursively(); throw error }
    }
  }
}
