package expo.modules.ruleencoder

import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.URI
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.tensorflow.lite.Interpreter

private class RuleVectors(private val rows: ByteArray, private val size: Int) {
  private val data = ByteBuffer.wrap(rows).order(ByteOrder.LITTLE_ENDIAN)
  private val count = data.getInt(0)
  private val hashes = IntArray(count) { data.getInt(4 + it * 4) }

  fun nearest(search: FloatArray, limit: Int): DoubleArray {
    val start = 4 + count * 4
    val scores = FloatArray(count) { row ->
      var score = 0f
      val at = start + row * size
      for (i in 0 until size) score += rows[at + i] * search[i]
      score
    }
    val best = scores.indices.sortedByDescending { scores[it] }.take(limit)
    return DoubleArray(best.size * 2) {
      val row = best[it / 2]
      if (it % 2 == 0) hashes[row].toDouble() else scores[row].toDouble()
    }
  }
}

private class Encoder(val modelUri: String) {
  private val interpreter =
    Interpreter(File(URI(modelUri)), Interpreter.Options().setNumThreads(2))
  private val vectors = mutableMapOf<String, RuleVectors>()

  fun nearest(ids: IntArray, vectorsUri: String, limit: Int): DoubleArray {
    val search = Array(1) { FloatArray(interpreter.getOutputTensor(0).shape()[1]) }
    interpreter.run(arrayOf(ids), search)
    return vectors
      .getOrPut(vectorsUri) { RuleVectors(File(URI(vectorsUri)).readBytes(), search[0].size) }
      .nearest(search[0], limit)
  }
}

class RuleEncoderModule : Module() {
  private var encoder: Encoder? = null

  override fun definition() = ModuleDefinition {
    Name("RuleEncoder")

    Constant("folder") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      Uri.fromFile(File(context.filesDir, "rules-search").apply { mkdirs() }).toString()
    }

    // why: closing the interpreter in OnDestroy can free it under a running search; it frees itself once unreachable.
    AsyncFunction("nearest") { ids: IntArray, modelUri: String, vectorsUri: String, limit: Int ->
      val current =
        encoder?.takeIf { it.modelUri == modelUri } ?: Encoder(modelUri).also { encoder = it }
      current.nearest(ids, vectorsUri, limit)
    }
  }
}
