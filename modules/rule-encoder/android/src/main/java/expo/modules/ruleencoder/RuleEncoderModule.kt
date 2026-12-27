package expo.modules.ruleencoder

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import org.tensorflow.lite.Interpreter

private class RuleVectors(private val rows: ByteArray, private val size: Int) {
  private val data = ByteBuffer.wrap(rows).order(ByteOrder.LITTLE_ENDIAN)
  private val count = data.getInt(0)
  private val hashes = IntArray(count) { data.getInt(4 + it * 4) }

  /** why: hash, score, hash, score: one flat list crosses to JavaScript much faster than objects. */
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

class RuleEncoderModule : Module() {
  private var interpreter: Interpreter? = null
  private val vectors = mutableMapOf<String, RuleVectors>()

  override fun definition() = ModuleDefinition {
    Name("RuleEncoder")

    AsyncFunction("nearest") { ids: IntArray, vectorsUri: String, limit: Int ->
      val encoder = interpreter ?: load().also { interpreter = it }
      val vector = Array(1) { FloatArray(encoder.getOutputTensor(0).shape()[1]) }
      encoder.run(arrayOf(ids), vector)
      vectors
        .getOrPut(vectorsUri) { RuleVectors(File(URI(vectorsUri)).readBytes(), vector[0].size) }
        .nearest(vector[0], limit)
    }

    OnDestroy {
      interpreter?.close()
      interpreter = null
    }
  }

  private fun load(): Interpreter {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val model =
      context.assets.openFd("search-encoder.tflite").use { file ->
        FileInputStream(file.fileDescriptor).channel.use {
          it.map(FileChannel.MapMode.READ_ONLY, file.startOffset, file.declaredLength)
        }
      }
    return Interpreter(model, Interpreter.Options().setNumThreads(2))
  }
}
