package com.example.data.local

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream

data class ProcessedItemImage(
    val localPath: String,
    val imageBase64: String,
)

class ImageStorageManager(context: Context) {
    private val appContext = context.applicationContext
    private val imagesDir = File(appContext.filesDir, "item_images").apply { mkdirs() }
    private val cameraTempDir = File(appContext.cacheDir, "camera_photos").apply { mkdirs() }

    fun createCameraCaptureUri(): Uri {
        val tempFile = File(cameraTempDir, "capture_${System.currentTimeMillis()}.jpg")
        return FileProvider.getUriForFile(
            appContext,
            "${appContext.packageName}.fileprovider",
            tempFile,
        )
    }

    fun getLocalFileIfExists(itemId: String): String {
        val file = File(imagesDir, "$itemId.jpg")
        return if (file.exists() && file.length() > 0L) file.absolutePath else ""
    }

    suspend fun saveImageFromUri(itemId: String, sourceUri: Uri): ProcessedItemImage =
        withContext(Dispatchers.IO) {
            val decoded = decodeOrientedBitmap(sourceUri)
                ?: throw IllegalArgumentException("Could not decode the selected image.")
            try {
                // 1. Save crisp high-res copy to device storage (max edge 1600px)
                val deviceBitmap = scaleBitmapDown(decoded, MAX_DEVICE_DIMENSION)
                val targetFile = File(imagesDir, "$itemId.jpg")
                FileOutputStream(targetFile).use { out ->
                    deviceBitmap.compress(Bitmap.CompressFormat.JPEG, 90, out)
                }
                if (deviceBitmap !== decoded) {
                    deviceBitmap.recycle()
                }

                // 2. Produce compact JPEG Base64 for Firestore cloud sync (<= 320,000 chars)
                val cloudBitmap = scaleBitmapDown(decoded, MAX_CLOUD_DIMENSION)
                val base64 = compressToBoundedBase64(cloudBitmap, MAX_BASE64_CHARS)
                if (cloudBitmap !== decoded) {
                    cloudBitmap.recycle()
                }

                ProcessedItemImage(
                    localPath = targetFile.absolutePath,
                    imageBase64 = base64,
                )
            } finally {
                decoded.recycle()
            }
        }

    suspend fun materializeFromBase64IfMissing(itemId: String, imageBase64: String): String =
        withContext(Dispatchers.IO) {
            if (imageBase64.isBlank()) return@withContext ""
            val targetFile = File(imagesDir, "$itemId.jpg")
            if (targetFile.exists() && targetFile.length() > 0L) {
                return@withContext targetFile.absolutePath
            }
            return@withContext try {
                val bytes = Base64.decode(imageBase64, Base64.DEFAULT)
                FileOutputStream(targetFile).use { out -> out.write(bytes) }
                targetFile.absolutePath
            } catch (_: Exception) {
                ""
            }
        }

    suspend fun deleteLocalImage(itemId: String) = withContext(Dispatchers.IO) {
        val targetFile = File(imagesDir, "$itemId.jpg")
        if (targetFile.exists()) {
            targetFile.delete()
        }
    }

    private fun decodeOrientedBitmap(uri: Uri): Bitmap? {
        val boundsOptions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        appContext.contentResolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, boundsOptions)
        }
        val sampleSize = calculateInSampleSize(
            boundsOptions.outWidth,
            boundsOptions.outHeight,
            MAX_DEVICE_DIMENSION,
            MAX_DEVICE_DIMENSION,
        )
        val decodeOptions = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        val rawBitmap = appContext.contentResolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, decodeOptions)
        } ?: return null

        val orientation = appContext.contentResolver.openInputStream(uri)?.use { stream ->
            ExifInterface(stream).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL,
            )
        } ?: ExifInterface.ORIENTATION_NORMAL

        val rotationDegrees = when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
        if (rotationDegrees == 0f) return rawBitmap

        val matrix = Matrix().apply { postRotate(rotationDegrees) }
        val rotated = Bitmap.createBitmap(
            rawBitmap,
            0,
            0,
            rawBitmap.width,
            rawBitmap.height,
            matrix,
            true,
        )
        if (rotated !== rawBitmap) {
            rawBitmap.recycle()
        }
        return rotated
    }

    private fun scaleBitmapDown(source: Bitmap, maxEdge: Int): Bitmap {
        val largestEdge = maxOf(source.width, source.height)
        if (largestEdge <= maxEdge) return source
        val scale = maxEdge.toFloat() / largestEdge.toFloat()
        val targetW = (source.width * scale).toInt().coerceAtLeast(1)
        val targetH = (source.height * scale).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(source, targetW, targetH, true)
    }

    private fun compressToBoundedBase64(bitmap: Bitmap, maxBase64Length: Int): String {
        var quality = 78
        var workingBitmap = bitmap
        while (true) {
            val out = ByteArrayOutputStream()
            workingBitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
            val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            if (encoded.length <= maxBase64Length) {
                if (workingBitmap !== bitmap) workingBitmap.recycle()
                return encoded
            }
            if (quality > 40) {
                quality -= 12
            } else {
                val nextW = (workingBitmap.width * 0.75f).toInt().coerceAtLeast(120)
                val nextH = (workingBitmap.height * 0.75f).toInt().coerceAtLeast(120)
                val smaller = Bitmap.createScaledBitmap(workingBitmap, nextW, nextH, true)
                if (workingBitmap !== bitmap) workingBitmap.recycle()
                workingBitmap = smaller
                quality = 65
                if (nextW <= 160 && nextH <= 160) {
                    val finalOut = ByteArrayOutputStream()
                    workingBitmap.compress(Bitmap.CompressFormat.JPEG, 50, finalOut)
                    val finalEncoded = Base64.encodeToString(finalOut.toByteArray(), Base64.NO_WRAP)
                    if (workingBitmap !== bitmap) workingBitmap.recycle()
                    return finalEncoded.take(maxBase64Length)
                }
            }
        }
    }

    private fun calculateInSampleSize(width: Int, height: Int, reqWidth: Int, reqHeight: Int): Int {
        var inSampleSize = 1
        if (height > reqHeight || width > reqWidth) {
            val halfHeight = height / 2
            val halfWidth = width / 2
            while ((halfHeight / inSampleSize) >= reqHeight && (halfWidth / inSampleSize) >= reqWidth) {
                inSampleSize *= 2
            }
        }
        return inSampleSize
    }

    private companion object {
        const val MAX_DEVICE_DIMENSION = 1600
        const val MAX_CLOUD_DIMENSION = 640
        const val MAX_BASE64_CHARS = 320_000
    }
}
